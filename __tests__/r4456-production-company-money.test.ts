// r4456: PB.02, PB.04, PB.05, PB.07, PB.12, PB.13, NY.60, NY.65, PF.16
import { beforeEach, describe, expect, it } from 'vitest'
import { MANDATE_STEPS } from '@/lib/production/companySettings'
import { agreement, db, fixed, id, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { approveInvoice, balance, invoiceDraft, ledger, openInvoiceGates, plan, refused } from './helpers/productionInvoice'

setupSelfBillingDocuments(['20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120660001_production_settings_balance_payouts'],
  ['billing_underlay.export', 'billing.settings.manage', 'contracts.read'])

const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date())
const shift = (days: number) => new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10)
const admin = (n: number) => id(n + 10), customer = (n: number) => id(n + 20), request = (n: number) => id(700 + n)
const settings = { validFrom: today, mode: 'deduct', surplus: 'next_invoice', minimumPayoutOre: null, payoutDay: null, accountVerification: null, invoiceHeading: null }
const payOut = { ...settings, surplus: 'pay_out', minimumPayoutOre: 5000, payoutDay: 25, accountVerification: 'Kunden visar kontot i portalen' }
type Saved = { id: string; replayed: boolean }
const saveSettings = (patch: object = {}, n = 1, actor = admin(n)) => value<Saved>('select public.ediel_save_production_settlement_settings_v1($1,$2,$3)', [id(n), actor, JSON.stringify({ ...settings, ...patch })])
const book = (amount: number | string, o: { n?: number; kind?: string; reason?: string; request?: string; actor?: string; customer?: string } = {}) => {
  const { n = 1, kind = 'opening', reason = 'Saldo från tidigare system', request: r = request(1), actor = admin(n), customer: c = customer(n) } = o
  return value<Saved & { balanceOre: string }>('select public.ediel_book_production_balance_v1($1,$2,$3,$4,$5,$6,$7)', [id(n), actor, c, r, kind, amount, reason])
}
const propose = (reason = 'final', o: { n?: number; amount?: number | null; request?: string; actor?: string; customer?: string } = {}) => {
  const { n = 1, amount = null, request: r = request(50), actor = admin(n), customer: c = customer(n) } = o
  return value<Saved & { amountOre: string }>('select public.ediel_propose_production_payout_v1($1,$2,$3,$4,$5,$6)', [id(n), actor, c, r, reason, amount])
}
const approve = (digits = '1234', payout = request(50), n = 1, actor = admin(n)) => value<Saved & { status: string }>('select public.ediel_approve_production_payout_v1($1,$2,$3,$4)', [id(n), actor, payout, digits])
const complete = (outcome: string, reference = 'Verifikat A1', payout = request(50), n = 1, actor = admin(n)) => value<Saved & { status: string }>('select public.ediel_complete_production_payout_v1($1,$2,$3,$4,$5)', [id(n), actor, payout, outcome, reference])
type Card = { balanceOre: string; availableOre: string; leftOn: string | null; suggestion: string | null; warnings: string[]; name: string
  history: Array<{ kind: string; amountOre: string; bookedBy: string | null; reason: string | null }>; payouts: Array<{ status: string; approvedBy: string | null; accountLastDigits: string | null; dueOn: string | null }> }
const card = (n = 1, actor = admin(n), c = customer(n)) => value<Card>('select public.ediel_production_customer_balance_v1($1,$2,$3)', [id(n), actor, c])
const overview = (n = 1, actor = admin(n)) => value<{ hiddenCustomers: number; customers: Card[]; payouts: Array<{ id: string; companyId: string; name: string }> }>('select public.ediel_production_payout_overview_v1($1,$2)', [id(n), actor])
const audit = async (action: string, n = 1) => value<number>('select count(*)::int from public.audit_logs where company_id=$1 and action=$2', [id(n), action])
const raw = async (sql: string, params: unknown[] = []) => { await db.exec('set session_replication_role=replica'); try { await db.query(sql, params) } finally { await db.exec('set session_replication_role=origin') } }
const revoke = (permission: string, n = 1) => raw('delete from public.user_permissions where user_id=$1 and permission_key=$2', [admin(n), permission])
beforeEach(async () => { for (const n of [1, 2, 3]) await db.query('update public.user_profiles set full_name=$2 where id=$1', [admin(n), `Handläggare ${n}`]) })

describe('how the company settles production', () => {
  it('saves one row for each change with who and when, and the same form twice is one row', async () => {
    const first = await saveSettings()
    expect(first.replayed).toBe(false)
    expect(await saveSettings()).toEqual({ id: first.id, replayed: true })
    expect((await saveSettings(payOut)).replayed).toBe(false)
    const history = await value<Array<Record<string, unknown>>>('select public.ediel_production_settlement_history_v1($1,$2)', [id(1), admin(1)])
    expect(history).toMatchObject([{ surplus: 'pay_out', minimumPayoutOre: '5000', payoutDay: 25, savedBy: 'Handläggare 1' }, { surplus: 'next_invoice', savedBy: 'Handläggare 1' }])
    expect(await audit('production_settlement_settings.saved')).toBe(2)
    expect(await value<Record<string, unknown>>('select public.ediel_read_production_settlement_settings_v1($1,$2)', [id(1), admin(1)])).toMatchObject({ surplus: 'pay_out' })
    // Bolag 2 ser och får ingenting av det.
    expect(await value('select public.ediel_production_settlement_history_v1($1,$2)', [id(2), admin(2)])).toEqual([])
  })
  it('refuses a payout choice that is not complete, an old start day and unknown fields', async () => {
    for (const patch of [{ payoutDay: null }, { minimumPayoutOre: null }, { accountVerification: ' ' }]) expect(await refused(() => saveSettings({ ...payOut, ...patch }))).toBe('production_settlement_payout_incomplete')
    expect(await refused(() => saveSettings({ validFrom: shift(-1) }))).toBe('production_settlement_date_passed')
    for (const patch of [{ mode: 'other' }, { validFrom: '2026-13-40' }, { payoutDay: 29 }, { accountNumber: '1' }, { minimumPayoutOre: '1.5' }]) expect(await refused(() => saveSettings({ ...payOut, ...patch }))).toBe('production_settings_invalid')
  })
  it('is closed for another company and for a person without the permission', async () => {
    expect(await refused(() => saveSettings({}, 1, admin(2)))).toBe('production_settings_forbidden')
    expect(await refused(() => value('select public.ediel_production_settlement_history_v1($1,$2)', [id(1), admin(2)]))).toBe('production_settings_forbidden')
    await revoke('billing.settings.manage')
    expect(await refused(() => saveSettings())).toBe('production_settings_forbidden')
    expect(await value('select count(*)::int from gridex_production_settings.settlement_settings')).toBe(0)
  })
})

describe('the company administrator saves the other production settings', () => {
  const model = { ...fixed, adjustmentOrePerKwh: '0' }
  const saveTerms = (patch: object = {}, kind = 'receipt_terms', actor = admin(1)) => value('select public.ediel_save_production_terms_v1($1,$2,$3,$4)', [id(1), actor, kind, JSON.stringify({
    validFrom: shift(1), termsText: null, priceModel: model, originGuaranteesIncluded: null, originGuaranteesTerms: null, selfBillingTerms: 'Avtalad rutin', mandate: null, noticeScope: 'none', notifiedOn: null, ...patch })])
  it('may save the price but not the mandate, and not for another company', async () => {
    expect(await refused(() => saveTerms())).toBe('no error')
    expect(await refused(() => saveTerms({}, 'receipt_terms', admin(2)))).toBe('production_settings_forbidden')
    const mandate = Object.fromEntries(MANDATE_STEPS.map(([step]) => [step, { included: true }]))
    expect(await refused(() => saveTerms({ mandate }, 'production_contract'))).toBe('production_mandate_platform_only')
  })
  it('takes the self-billing text from its one place, whatever the form sends', async () => {
    await agreement(1); await saveTerms({ selfBillingTerms: 'En annan text' })
    expect(await value(`select self_billing_terms from gridex_production_settings.term_versions where company_id=$1 order by sequence_number desc limit 1`, [id(1)])).toBe('Avtalad rutin')
  })
  it('still can not switch production contracts on', async () => {
    expect(await refused(() => value('select public.ediel_set_production_offer_v1($1,$2,true,$3,null,$4,null)', [id(1), admin(1), today, 'Prov']))).toBe('production_settings_forbidden')
  })
})

describe('one text for self-billing', () => {
  const text = { termsText: 'Avtalad rutin', approvalMethod: 'silent', objectionFrom: 'issuedOn', approvalInstructions: 'Svara', objectionInstructions: 'Invänd', objectionDays: 7 }
  const saveText = (termsText: string, change: object | null = null, n = 1, actor = admin(n)) => value<Saved & { termVersions: number }>('select public.ediel_save_self_billing_terms_v1($1,$2,$3,$4)', [id(n), actor, JSON.stringify({ ...text, termsText }), change && JSON.stringify(change)])
  const versions = async (n = 1) => (await db.query<{ day: string; text: string; price: string }>(`select valid_from::text "day",self_billing_terms "text",price_model->>'fixedOrePerKwh' price from gridex_production_settings.term_versions where company_id=$1 and kind='receipt_terms' order by sequence_number`, [id(n)])).rows
  it('changes the settings and the terms together, and keeps the start day of a planned price', async () => {
    await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by,self_billing_terms) values ($1,'receipt_terms',$2,$3,$4,'Avtalad rutin')`,
      [id(1), shift(40), JSON.stringify({ ...fixed, fixedOrePerKwh: '70' }), admin(1)])
    expect(await saveText('Avtalad rutin')).toMatchObject({ replayed: false, termVersions: 0 })
    expect(await saveText('Avtalad rutin')).toMatchObject({ replayed: true, termVersions: 0 })
    expect(await refused(() => saveText('Ny text'))).toBe('production_notice_scope_required')
    expect(await refused(() => saveText('Ny text', { noticeScope: 'consumer', notifiedOn: today, validFrom: shift(20) }))).toBe('production_notice_too_short')
    expect(await saveText('Ny text', { noticeScope: 'none' })).toMatchObject({ termVersions: 2 })
    expect((await versions()).slice(-2)).toEqual([{ day: today, text: 'Ny text', price: '50' }, { day: shift(40), text: 'Ny text', price: '70' }])
    expect(await saveText('Ny text', { noticeScope: 'none' })).toMatchObject({ replayed: true, termVersions: 0 })
    expect((await versions(2)).map(v => v.text)).toEqual(['Avtalad rutin'])
  })
  it('fills in the first text without a question, and keeps the same characters in both places', async () => {
    await db.query(`insert into gridex_production_settings.term_versions(company_id,kind,valid_from,price_model,created_by) values ($1,'receipt_terms',$2,$3,$4)`, [id(1), today, JSON.stringify(fixed), admin(1)])
    expect(await saveText(' Avtalad rutin  ')).toMatchObject({ termVersions: 1 })
    expect((await versions()).at(-1)).toEqual({ day: today, text: 'Avtalad rutin', price: '50' })
    expect(await value(`select terms->>'termsText' from gridex_production_settings.self_billing_settings where company_id=$1 order by seq desc limit 1`, [id(1)])).toBe('Avtalad rutin')
    expect(await refused(() => saveText('Avtalad rutin', { noticeScope: 'other' }))).toBe('no error')
  })
  it('can not be made different through the older call, and is closed for another company', async () => {
    expect(await refused(() => value('select public.ediel_save_self_billing_settings_v1($1,$2,$3)', [id(1), admin(1), JSON.stringify({ ...text, termsText: 'Annan text' })]))).toBe('production_notice_scope_required')
    expect(await refused(() => saveText('Avtalad rutin', null, 1, admin(2)))).toBe('self_billing_forbidden')
  })
})

describe('the gates for production contracts', () => {
  const gaps = (n = 1) => value<unknown[]>('select gridex_production_settings.contract_template_gaps_v1($1)', [id(n)])
  it('sees the template only when it is approved and locked, and only for the right company', async () => {
    const missing = [{ code: 'contract_template_missing' }]
    await raw(`delete from public.legal_template_versions where legal_template_id in (select id from public.legal_templates where module_key='production_terms')`)
    expect(await gaps()).toEqual(missing)
    await raw(`insert into public.tenant_legal_overrides(company_id,module_key,legal_mode,title,body,content_sha256,status) values ($1,'production_terms','replacement','Villkor','Text',repeat('a',64),'draft')`, [id(1)])
    expect(await gaps()).toEqual(missing)
    await raw(`update public.tenant_legal_overrides set status='approved',locked_at=now() where company_id=$1`, [id(1)])
    expect(await gaps()).toEqual([]); expect(await gaps(2)).toEqual(missing)
  })
  it('has no missing flow left', async () => { expect(await value('select gridex_production_settings.missing_flows_v1()')).toEqual([]) })
  it('counts unpaid statements, balances and open objections before the company is closed', async () => {
    const check = (n = 1) => value<Record<string, unknown>>('select gridex_production_settings.production_shutdown_check_v1($1)', [id(n)])
    const flat = async (n = 1) => JSON.stringify(await check(n))
    expect(await flat()).toContain('"openObjections":0'); expect(await flat()).toContain('"unpaidCompensation":0')
    await vat(1); await agreement(1); await statement()
    expect(await flat()).toContain('"unpaidCompensation":1')
    await book(100)
    expect(await flat()).toContain('"customersWithBalance":1'); expect(await flat(2)).toContain('"customersWithBalance":0')
  })
})

describe('opening balance and correction', () => {
  it('books exact öre once, also when the button is pressed twice', async () => {
    expect(await book('900719925474099')).toMatchObject({ replayed: false, balanceOre: '900719925474099' })
    expect(await book('900719925474099')).toMatchObject({ replayed: true, balanceOre: '900719925474099' })
    expect(await refused(() => book(5))).toBe('production_balance_request_used')
    expect(await refused(() => book(5, { request: request(2) }))).toBe('production_opening_exists')
    expect(await book(-99, { kind: 'correction', request: request(3), reason: 'Fel i underlaget' })).toMatchObject({ balanceOre: '900719925474000' })
    expect(await audit('production_balance.opening')).toBe(1)
    expect((await card()).history).toMatchObject([{ kind: 'correction', amountOre: '-99', reason: 'Fel i underlaget', bookedBy: 'Handläggare 1' }, { kind: 'opening' }])
  })
  it('needs a reason, an amount and the right kind', async () => {
    for (const o of [{ reason: ' ' }, { kind: 'credited' }, { kind: 'applied' }, { kind: 'payout_failed' }]) expect(await refused(() => book(5, o))).toBe('production_balance_invalid')
    expect(await refused(() => book(0))).toBe('production_balance_invalid')
  })
  it('never crosses companies, for reading or writing', async () => {
    await book(100); await book(700, { n: 2, request: request(9) })
    for (const run of [() => book(5, { actor: admin(2), request: request(4) }), () => book(5, { customer: customer(2), request: request(4) }), () => card(1, admin(2)), () => card(1, admin(1), customer(2)), () => overview(1, admin(2))]) {
      expect(await refused(run)).toBe('production_balance_forbidden')
    }
    expect(await refused(() => book(100, { n: 2, request: request(1) }))).toBe('production_balance_request_used')
    expect((await overview()).customers.map(c => c.name)).toEqual(['Syntetisk kund 1']); expect((await overview(2)).customers.map(c => c.balanceOre)).toEqual(['700'])
    expect([await balance(1), await balance(2)].map(Number)).toEqual([100, 700])
  })
  it('needs the permission to approve invoices, reading does not', async () => {
    await book(100); await revoke('billing_underlay.export')
    expect(await refused(() => book(5, { kind: 'correction', request: request(4) }))).toBe('production_balance_forbidden')
    expect((await card()).balanceOre).toBe('100')
  })
})

describe('payout', () => {
  it('goes from proposal to a named approval to paid, and each step is booked once', async () => {
    await book(12345)
    expect(await card()).toMatchObject({ leftOn: '2026-01-01', suggestion: 'final', warnings: [], availableOre: '12345' })
    expect(await propose()).toMatchObject({ replayed: false, amountOre: '12345' }); expect(await propose()).toMatchObject({ replayed: true })
    expect(await ledger()).toEqual([['opening', 12345]]); expect((await card()).availableOre).toBe('0')
    expect(await refused(() => propose('final', { request: request(51) }))).toBe('production_payout_open')
    expect(await refused(() => complete('confirmed'))).toBe('production_payout_status_changed')
    for (const digits of ['1', '12345', '12a4', '']) expect(await refused(() => approve(digits))).toBe('production_payout_account_invalid')
    expect(await approve()).toMatchObject({ status: 'approved', replayed: false }); expect(await approve()).toMatchObject({ replayed: true })
    expect(await complete('confirmed')).toMatchObject({ replayed: false }); expect(await complete('confirmed')).toMatchObject({ replayed: true })
    expect(await ledger()).toEqual([['opening', 12345], ['payout_approved', -12345], ['payout_confirmed', 0]])
    expect(await card()).toMatchObject({ balanceOre: '0', suggestion: null, payouts: [{ status: 'confirmed', approvedBy: 'Handläggare 1', accountLastDigits: '1234' }] })
    expect(await refused(() => complete('failed'))).toBe('production_payout_status_changed')
  })
  it('puts the money back when the payment failed, and a withdrawn proposal books nothing', async () => {
    await book(500); await propose(); await approve(); await complete('failed', 'Kontot avvisades')
    expect(await ledger()).toEqual([['opening', 500], ['payout_approved', -500], ['payout_failed', 500]])
    await propose('final', { request: request(51) }); await complete('cancelled', 'Fel konto', request(51))
    expect(await ledger()).toHaveLength(3); expect((await card()).availableOre).toBe('500')
  })
  it('never pays more than the balance', async () => {
    await book(500)
    expect(await refused(() => propose('manual', { amount: 501 }))).toBe('production_payout_balance_low')
    await propose('manual', { amount: 400 })
    expect(await refused(() => book(-101, { kind: 'correction', request: request(2) }))).toBe('production_payout_balance_low')
    await book(-100, { kind: 'correction', request: request(2) })
    await raw(`insert into gridex_production_settings.credit_ledger(company_id,customer_id,kind,amount_ore,reason,created_by) values ($1,$2,'correction',-1,'Prov',$3)`, [id(1), customer(1), admin(1)])
    expect(await refused(() => approve())).toBe('production_payout_balance_low')
  })
  it('needs a named person', async () => {
    await book(500); await propose(); await db.query('update public.user_profiles set full_name=null where id=$1', [admin(1)])
    expect(await refused(() => approve())).toBe('production_payout_name_missing')
  })
  it('is closed for another company and without the permission', async () => {
    await book(500); await propose()
    expect(await refused(() => approve('1234', request(50), 1, admin(2)))).toBe('production_balance_forbidden')
    expect(await refused(() => approve('1234', request(50), 2))).toBe('production_payout_not_found')
    expect(await refused(() => complete('cancelled', 'Prov', request(50), 2))).toBe('production_payout_not_found')
    await revoke('billing_underlay.export')
    expect(await refused(() => approve())).toBe('production_balance_forbidden')
  })
  it('follows the choice of the company for a customer that stays', async () => {
    await raw('update public.customer_supply_periods set end_date=null where id=$1', [id(51)])
    await book(5000)
    expect(await card()).toMatchObject({ leftOn: null, suggestion: null })
    expect(await refused(() => propose('surplus'))).toBe('production_payout_not_due'); expect(await refused(() => propose('final'))).toBe('production_payout_not_due')
    await saveSettings({ ...payOut, minimumPayoutOre: 5001 }); expect((await card()).suggestion).toBeNull()
    await saveSettings(payOut); expect((await card()).suggestion).toBe('surplus')
    await propose('surplus'); expect((await card()).payouts[0].dueOn).toMatch(/-25$/)
  })
  it('waits while an invoice plan already uses the money, and after a planned invoice the plan sees the payout', async () => {
    await openInvoiceGates(); await db.query(`update public.customers set customer_type='private' where id=$1`, [customer(1)])
    await vat(1); await agreement(1); await statement(); await invoiceDraft({ amount: 10 }); await plan()
    await book(500)
    expect((await card()).warnings).toEqual(['invoice_open', 'statement_pending'])
    expect(await refused(() => propose())).toBe('production_payout_invoice_open')
    await plan(); await approveInvoice()
    expect((await card()).warnings).toEqual([])
    expect(await propose()).toMatchObject({ amountOre: String(Number(await balance())) })
  })
  it('makes the list for the company in one press, and leaves out customers that need a person first', async () => {
    const all = (n = 1, actor = admin(n)) => value<{ created: number; amountOre: string }>('select public.ediel_propose_production_payouts_v1($1,$2)', [id(n), actor])
    await book(500); await book(700, { n: 2, request: request(9) })
    await raw(`insert into public.customer_legal_records(company_id,customer_id,kind,occurred_on,legal_basis) values ($1,$2,'estate_case','2026-01-02','Prov')`, [id(2), customer(2)])
    expect(await refused(() => all(1, admin(2)))).toBe('production_balance_forbidden')
    expect(await all()).toEqual({ created: 1, amountOre: '500' }); expect(await all()).toEqual({ created: 0, amountOre: '0' })
    expect(await all(2)).toEqual({ created: 0, amountOre: '0' }); expect((await overview(2)).customers[0].warnings).toEqual(['estate'])
    expect((await overview()).payouts).toMatchObject([{ companyId: id(1), name: 'Syntetisk kund 1' }])
  })
  it('is refused when an agent has no payout in its mandate', async () => {
    await book(700, { n: 2, request: request(9) })
    await raw(`update gridex_production_settings.term_versions set mandate=jsonb_set(mandate,'{payout}','{"included":false,"responsible":"Köparen"}') where company_id=$1 and mandate is not null`, [id(2)])
    expect(await refused(() => propose('final', { n: 2 }))).toBe('production_payout_not_in_mandate')
  })
})

describe('around the customer', () => {
  it('shows the portal only the own customer, without the names of employees', async () => {
    const portal = (n: number, c = customer(n)) => value<Record<string, unknown>>('select public.gridex_read_portal_production_v1($1,$2)', [id(n), c])
    await vat(1); await agreement(1); await statement(); await book(500, { reason: 'Intern anteckning' }); await propose(); await approve()
    const own = await portal(1)
    expect(own).toMatchObject({ hasProduction: true, balanceOre: '0', months: [{ periodMonth: expect.stringContaining('2026-01'), compensationOre: '6000', settled: false }],
      bookings: [{ kind: 'payout_approved' }, { kind: 'opening', amountOre: '500' }], payouts: [{ amountOre: '500', status: 'approved', accountLastDigits: '1234' }] })
    expect(JSON.stringify(own)).not.toMatch(/Handläggare|Intern anteckning/)
    expect(await portal(2)).toMatchObject({ balanceOre: '0', months: [], bookings: [] })
    expect(await refused(() => portal(1, customer(2)))).toBe('production_portal_not_found')
  })
  it('keeps the customer while money is left', async () => {
    const anonymize = (n = 1) => db.query('update public.customers set anonymized_at=now() where id=$1', [customer(n)])
    await book(500); expect(await refused(() => anonymize())).toBe('customer_production_balance_open')
    expect(await refused(() => anonymize(2))).not.toBe('customer_production_balance_open')
  })
  it('is closed for everyone except the server', async () => {
    const open = await db.query(`select p.oid::regprocedure::text f,r.rolname from pg_proc p join pg_namespace n on n.oid=p.pronamespace cross join pg_roles r
      where r.rolname in ('anon','authenticated') and has_function_privilege(r.oid,p.oid,'execute') and (n.nspname='gridex_production_settings'
       or p.proname in ('ediel_save_self_billing_terms_v1','ediel_save_self_billing_settings_v1','ediel_save_production_settlement_settings_v1','ediel_production_settlement_history_v1','ediel_book_production_balance_v1','ediel_propose_production_payout_v1',
        'ediel_propose_production_payouts_v1','ediel_approve_production_payout_v1','ediel_complete_production_payout_v1','ediel_production_payout_overview_v1','ediel_production_approved_payouts_v1','ediel_production_customer_balance_v1','gridex_read_portal_production_v1',
        'gridex_read_portal_production_day_v1','ediel_production_month_report_v1','ediel_production_retention_v1','ediel_run_production_final_payouts_v1','ediel_run_production_specifications_v1','ediel_production_specifications_v1','ediel_mark_production_specification_v1'))`)
    expect(open.rows).toEqual([])
    expect(await value(`select has_function_privilege('service_role','public.ediel_approve_production_payout_v1(uuid,uuid,uuid,text)','execute')`)).toBe(true)
  })
})
