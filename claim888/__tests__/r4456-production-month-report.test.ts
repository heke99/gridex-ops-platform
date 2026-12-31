// r4456: PB.07, PB.13, NY.64, NY.65, PF.16
// Månadsrapporten, lagringstiden och kundens kvartsvärden i databasen. Allt är påhittade uppgifter.
import { describe, expect, it } from 'vitest'
import { agreement, db, id, setupSelfBillingDocuments, statement, value, vat } from './helpers/selfBillingDocuments'
import { approveInvoice, balance, invoiceDraft, openInvoiceGates, plan, refused } from './helpers/productionInvoice'

setupSelfBillingDocuments(['20270120657001_production_invoice_offset', '20270120658001_production_offset_settlement', '20270120660001_production_settings_balance_payouts'],
  ['billing_underlay.export', 'billing.settings.manage'])

const admin = (n: number) => id(n + 10), customer = (n: number) => id(n + 20)
const month = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(new Date()).slice(0, 7)
const before = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 2, 1)).toISOString().slice(0, 7)
type Report = Record<'openingOre' | 'compensationOre' | 'compensationVatOre' | 'feeOre' | 'feeVatOre' | 'otherOre' | 'usedOre' | 'paidOutOre' | 'closingOre', string> & { problems: string[]; finished: boolean }
const report = (m = month, n = 1, actor = admin(n)) => value<Report>('select public.ediel_production_month_report_v1($1,$2,$3)', [id(n), actor, m])
const book = (amount: number, request: number, n = 1, kind = 'correction') => value('select public.ediel_book_production_balance_v1($1,$2,$3,$4,$5,$6,$7)', [id(n), admin(n), customer(n), id(700 + request), kind, amount, 'Prov av rapport'])
const raw = async (sql: string, params: unknown[] = []) => { await db.exec('set session_replication_role=replica'); try { await db.query(sql, params) } finally { await db.exec('set session_replication_role=origin') } }
const payout = async (amount: number) => {
  await db.query('update public.user_profiles set full_name=$2 where id=$1', [admin(1), 'Handläggare'])
  await value('select public.ediel_propose_production_payout_v1($1,$2,$3,$4,$5,$6)', [id(1), admin(1), customer(1), id(750), 'manual', amount])
  await value('select public.ediel_approve_production_payout_v1($1,$2,$3,$4)', [id(1), admin(1), id(750), '1234'])
}
const adds = (r: Report) => BigInt(r.openingOre) + BigInt(r.compensationOre) - BigInt(r.feeOre) + BigInt(r.otherOre) - BigInt(r.usedOre) - BigInt(r.paidOutOre)
// Subtracting a month in UTC can leave a late booking in the same Swedish month.
const previousMonthBooking = "(date_trunc('month', created_at at time zone 'Europe/Stockholm') - interval '1 month') at time zone 'Europe/Stockholm'"
/** Ett helt flöde: 1 000 öre från förra månaden, 75 kr ersättning med moms, 40 kr avdrag och 10 kr utbetalning. */
async function wholeFlow() {
  await openInvoiceGates(); await book(1000, 1, 1, 'opening')
  await raw(`update gridex_production_settings.credit_ledger set created_at=${previousMonthBooking} where kind='opening'`)
  await db.query("update public.customers set customer_type='private'"); await vat(1, true); await agreement(1)
  await statement(); await invoiceDraft({ amount: 40 }); await plan(); await approveInvoice(); await payout(1000)
}

describe('the month report', () => {
  it('places the opening in the preceding Swedish month across short months and New Year', async () => {
    for (const [instant, expected] of [
      ['2026-12-30 23:30+00', '2026-11'],
      ['2026-12-31 23:00+00', '2026-12'],
      ['2028-03-30 22:30+00', '2028-02'],
      ['2026-07-31 22:00+00', '2026-07'],
    ]) {
      expect(await value(`select to_char((${previousMonthBooking}) at time zone 'Europe/Stockholm', 'YYYY-MM')
        from (select $1::timestamptz as created_at) as booking`, [instant])).toBe(expected)
    }
  })
  it('adds up to the balance and shows the VAT, in öre', async () => {
    await wholeFlow()
    const now = await report()
    expect(now).toMatchObject({ openingOre: '1000', compensationOre: '7500', compensationVatOre: '1500', feeOre: '0', otherOre: '0', usedOre: '4000', paidOutOre: '1000', closingOre: '3500', problems: [], finished: false })
    expect(adds(now)).toBe(BigInt(now.closingOre)); expect(Number(now.closingOre)).toBe(await balance())
    expect(await report(before)).toMatchObject({ openingOre: '0', otherOre: '1000', compensationOre: '0', closingOre: '1000', problems: [], finished: true })
  })
  it('counts a failed payout as money that came back', async () => {
    await book(1000, 1); await payout(600)
    await value('select public.ediel_complete_production_payout_v1($1,$2,$3,$4,$5)', [id(1), admin(1), id(750), 'failed', 'Fel konto'])
    expect(await report()).toMatchObject({ paidOutOre: '0', closingOre: '1000', problems: [] })
  })
  it('puts a booking in the Swedish month, also at midnight', async () => {
    await book(1000, 1); await book(20, 2)
    await raw("update gridex_production_settings.credit_ledger set created_at='2026-06-30 21:59:59.999+00' where amount_ore=1000")
    await raw("update gridex_production_settings.credit_ledger set created_at='2026-06-30 22:00:00+00' where amount_ore=20")
    expect(await report('2026-06')).toMatchObject({ otherOre: '1000', closingOre: '1000' })
    expect(await report('2026-07')).toMatchObject({ openingOre: '1000', otherOre: '20', closingOre: '1020' })
  })
  it('says which part does not agree with its source', async () => {
    await wholeFlow()
    const broken = async (sql: string) => { await db.exec('savepoint broken'); await raw(sql); const { problems } = await report(); await db.exec('rollback to savepoint broken'); return problems }
    expect(await broken("update gridex_production_settings.credit_ledger set amount_ore=amount_ore+1 where kind='credited'")).toEqual(['compensation'])
    expect(await broken("update gridex_production_settings.credit_ledger set amount_ore=amount_ore-1 where kind='applied'")).toEqual(['used'])
    expect(await broken("update gridex_production_settings.credit_ledger set amount_ore=amount_ore-1 where kind='payout_approved'")).toEqual(['paid_out'])
    expect(await broken("delete from gridex_production_settings.credit_ledger where kind='payout_approved'")).toEqual(['paid_out'])
    expect(await broken("update gridex_production_settings.compensation_statements set result=jsonb_set(result,'{feesSekIncVat}','5')")).toEqual(['fee'])
  })
  it('warns when a new kind of booking is not part of the sum', async () => {
    await book(1000, 1); await db.exec('alter table gridex_production_settings.credit_ledger drop constraint credit_ledger_kind')
    await raw("insert into gridex_production_settings.credit_ledger(company_id,customer_id,kind,amount_ore,created_by) values ($1,$2,'something_new',7,$3)", [id(1), customer(1), admin(1)])
    expect(await report()).toMatchObject({ closingOre: '1007', problems: ['sum'] })
  })
  it('keeps two companies apart and needs the permission', async () => {
    await book(1000, 1); await book(77, 2, 2)
    expect(await report()).toMatchObject({ closingOre: '1000' }); expect(await report(month, 2)).toMatchObject({ closingOre: '77' })
    expect(await refused(() => report(month, 1, admin(2)))).toBe('production_balance_forbidden')
    expect(await refused(() => value('select public.ediel_production_retention_v1($1,$2)', [id(1), admin(2)]))).toBe('production_balance_forbidden')
    for (const m of ['2026-13', '', '2026-1', "2026-01'"]) expect(await refused(() => report(m))).toBe('production_report_month_invalid')
    await raw('delete from public.user_permissions where user_id=$1 and permission_key=$2', [admin(1), 'billing_underlay.read'])
    expect(await refused(() => report())).toBe('production_balance_forbidden')
  })
})

describe('how long the documents are kept', () => {
  type Row = { source: string; fiscalYearEnd: string | null; keptThrough: string | null; records: number }
  const kept = async (n = 1) => value<{ deletionActivated: boolean; rows: Row[] }>('select public.ediel_production_retention_v1($1,$2)', [id(n), admin(n)])
  const fiscal = (day: string, n = 1) => raw('insert into public.company_fiscal_year_ends(company_id,fiscal_year_end,decided_by) values ($1,$2,$3) on conflict (company_id) do update set fiscal_year_end=excluded.fiscal_year_end', [id(n), day, admin(n)])
  const at = (day: string) => raw('update gridex_production_settings.credit_ledger set created_at=$1::date+interval \'12 hours\'', [day])
  it('gives no day while the accounting year is unknown', async () => {
    await book(1000, 1)
    expect(await kept()).toMatchObject({ deletionActivated: false, rows: [{ source: 'credit_ledger', fiscalYearEnd: null, keptThrough: null, records: 1 }] })
    await fiscal('2026-12-31', 2); expect((await kept()).rows[0].keptThrough).toBeNull()
  })
  it('keeps through the seventh calendar year after the accounting year ended', async () => {
    await book(1000, 1); await fiscal('2026-12-31'); await at('2026-05-10')
    expect((await kept()).rows).toEqual([{ source: 'credit_ledger', fiscalYearEnd: '2026-12-31', keptThrough: '2033-12-31', records: 1 }])
    await fiscal('2026-04-30'); expect((await kept()).rows[0]).toMatchObject({ fiscalYearEnd: '2027-04-30', keptThrough: '2034-12-31' })
    // En bokning före det angivna räkenskapsåret har inget känt år.
    await at('2025-04-30'); expect((await kept()).rows[0].keptThrough).toBeNull()
  })
  it('lets nobody remove or change what has to be kept', async () => {
    await wholeFlow()
    for (const table of ['self_billing_documents', 'compensation_statements', 'credit_ledger', 'settlement_settings'])
      for (const sql of [`delete from gridex_production_settings.${table}`, `truncate gridex_production_settings.${table} cascade`])
        if (table !== 'settlement_settings' || sql.startsWith('truncate')) expect(await refused(() => db.query(sql)), sql).not.toBe('no error')
    expect((await kept()).rows.map(row => row.source)).toEqual(expect.arrayContaining(['compensation_statements', 'credit_ledger', 'invoice_offsets', 'production_payouts', 'self_billing_documents']))
  })
  it('keeps the customer as long as the last booking, also without an invoice', async () => {
    const until = () => value<string>('select public.gridex_customer_retention_until_v1($1)::text', [customer(1)])
    await raw("update public.customers set created_at='2020-01-01' where id=$1", [customer(1)]); await raw('delete from public.customer_supply_periods where customer_id=$1', [customer(1)])
    const earlier = await until(); await book(1000, 1); await at('2026-05-10')
    expect(earlier.slice(0, 4)).toBe('2029'); expect(await until()).toBe('2035-01-01')
  })
})

describe('the customer sees the own production', () => {
  const day = (statementId: string, d = '2026-01-01', n = 1, c = customer(n)) => value<{ quarters: Array<{ start: string; kwh: string }> }>('select public.gridex_read_portal_production_day_v1($1,$2,$3,$4)', [id(n), c, statementId, d])
  it('quarter by quarter, and never for another customer or company', async () => {
    await vat(1); const saved = await statement()
    const { quarters } = await day(saved)
    expect(quarters).toHaveLength(96); expect(new Date(quarters[0].start).toISOString()).toBe('2025-12-31T23:00:00.000Z'); expect(quarters.every(q => q.kwh === '1.25')).toBe(true)
    expect((await day(saved, '2026-01-02')).quarters).toEqual([])
    expect(await refused(() => day(saved, '2026-01-01', 2))).toBe('production_portal_not_found')
    expect(await refused(() => day(saved, '2026-01-01', 1, customer(2)))).toBe('production_portal_not_found')
  })
  it('with the VAT status and the kind of terms', async () => {
    const own = () => value<{ vat: unknown; months: unknown[] }>('select public.gridex_read_portal_production_v1($1,$2)', [id(1), customer(1)])
    expect((await own()).vat).toBeNull(); await vat(1, true); await statement()
    expect(await own()).toMatchObject({ vat: { status: 'taxable', vatNumber: 'SE000000000001', validFrom: '2026-01-01' }, months: [{ contract: false }] })
  })
})
