// The customer's money through credit notes, deductions, withdrawal and refunds. First the reviewed cases one by one, then
// random chains where every step must keep: what the customer has to come = what they paid minus what they are to stand for.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { asRole, createWaveDatabase, insertFixture } from './helpers/waveDatabase'

const id = (n: number) => `99950000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [company, customer, staff] = [1, 2, 3].map(id)
const [oldContract, newContract, thirdContract] = [0x10, 0x11, 0x12].map(id)
type Json = Record<string, unknown>
const at = { created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }

let db: PGlite
let serial = 0x100
const next = () => id(serial++)
const rows = async <R = Json>(sql: string, args: unknown[] = []) => (await db.query<R>(sql, args)).rows
const value = async <R = number>(sql: string, args: unknown[] = []) => (await rows<{ r: R }>(`select ${sql} r`, args))[0].r
const job = async () => (await asRole<{ r: number }>(db, 'service_role', 'select public.gridex_open_credit_refund_tasks_v1($1) r', [company]))[0].r
/** Without triggers: the state another part of the system has already written. */
async function silently(sql: string, args: unknown[] = []) {
  await db.exec('set session_replication_role = replica')
  await db.query(sql, args)
  await db.exec('set session_replication_role = origin')
}

const contract = (key: string, status: string) => insertFixture(db, 'public.customer_contracts', { id: key, company_id: company, customer_id: customer, status, contract_name: 'Elavtal',
  customer_contract_reference: `K-${key.slice(-4)}`, energy_direction: 'consumption', ...at })
const itemOf = (invoice: string) => `${invoice.slice(0, 9)}f${invoice.slice(10)}`
async function invoice(owner: string, amount: number, o: { status?: string; also?: string; compensation?: number; over?: Json } = {}) {
  const key = next(), status = o.status ?? 'sent', ex = amount * 0.8, run = next()
  await insertFixture(db, 'public.invoice_export_items', { id: itemOf(key), company_id: company, customer_id: customer, export_run_id: id(9), pricing_run_id: run, provider: 'file_export', environment: 'production',
    status: status === 'draft' ? 'pending' : 'sent', amount_ex_vat: ex, vat_amount: amount - ex, amount_inc_vat: amount, attempt_count: 0, ...at })
  await insertFixture(db, 'public.customer_invoices', { id: key, company_id: company, customer_id: customer, customer_contract_id: owner, invoice_export_item_id: itemOf(key), invoice_number: `F-${key.slice(-4)}`,
    invoice_reference: `R-${key.slice(-4)}`, status, currency: 'SEK', amount_ex_vat: ex, vat_amount: amount - ex, amount_inc_vat: amount, source_system: 'canonical_invoice_export', paid_at: status === 'paid' ? at.created_at : null, metadata: {}, ...at, ...o.over })
  for (const contractId of o.also ? [owner, o.also] : []) {
    await insertFixture(db, 'gridex_invoice_groups.sources', { company_id: company, billing_underlay_id: next(), invoice_id: key, snapshot: { contractId } })
  }
  if (o.compensation) await insertFixture(db, 'gridex_invoice_groups.manual_invoice_lines', { id: next(), company_id: company, customer_id: customer, customer_contract_id: owner, request_key: next(), kind: 'compensation', description: 'Avbrottsersättning',
    amount_ex_vat: -o.compensation * 0.8, vat_rate: 0.25, reason: 'Avbrott', status: 'applied', created_by: staff, created_by_label: 'Anna', created_at: at.created_at, applied_pricing_run_id: run, applied_at: at.created_at, decided_by: id(4), decided_by_label: 'Bo', decided_at: at.created_at, decision_reason: 'Rätt' })
  return key
}
/** A credit note as it is issued; the rule for a withdrawn contract runs when the transaction ends. */
async function creditNote(of: string, amount: number) {
  const key = next(), ex = amount * 0.8, number = `KR-${(serial - 0x100).toString().padStart(6, '0')}`
  await insertFixture(db, 'gridex_invoice_groups.single_credit_notes', { id: key, company_id: company, original_invoice_id: of, original_invoice_number: `F-${of.slice(-4)}`, credit_number: number, mode: 'lines',
    idempotency_key: `key-${number}`, request_sha256: 'b'.repeat(64), reason: 'Fel', currency: 'SEK', amount_ex_vat: -ex, vat_amount: ex - amount, amount_inc_vat: -amount, issued_by: staff, issued_at: new Date(Date.UTC(2026, 11, 10) + serial * 1000).toISOString() })
  await insertFixture(db, 'gridex_invoice_groups.single_credit_note_lines', { company_id: company, credit_note_id: key, original_invoice_id: of, original_line_id: next(), vat_rate: 0.25, amount_ex_vat: -ex, vat_amount: ex - amount, amount_inc_vat: -amount })
  // The same function the deferred trigger calls, for the row that was written without triggers.
  await db.exec(`create temp table if not exists issued_note (like gridex_invoice_groups.single_credit_notes); truncate issued_note;
    drop trigger if exists run on issued_note; create trigger run after insert on issued_note for each row execute function gridex_billing_source.refund_withdrawn_credit_v1()`)
  await db.query('insert into issued_note select * from gridex_invoice_groups.single_credit_notes where id = $1', [key])
  return key
}
const deductions = (target: string) => value<Array<{ creditNoteId: string; originalInvoiceId: string; amountIncVat: string; amountExVat: string; vatAmount: string; creditNumber: string }>>(
  `gridex_invoice_groups.provider_credit_deductions_v1($1,$2,'file_export')`, [company, target])
/** The invoice is sent with the deductions the system gives it. */
async function send(target: string) {
  for (const d of await deductions(target)) {
    await silently(`insert into gridex_invoice_groups.single_credit_allocations (company_id, credit_note_id, original_invoice_id, vat_rate, row_reference, target_invoice_id, target_item_id, dispatch_entry_id, amount_ex_vat, vat_amount, amount_inc_vat)
      values ($1,$2,$3,0.25,$4,$5,$6,$6,$7,$8,$9)`, [company, d.creditNoteId, d.originalInvoiceId, `${d.creditNumber}-1`, target, itemOf(target), d.amountExVat, d.vatAmount, d.amountIncVat])
  }
  await silently(`update public.customer_invoices i set status = 'sent', credit_deducted_inc_vat = nullif(x.taken, 0), amount_to_pay_inc_vat = case when x.taken > 0 then i.amount_inc_vat - x.taken end from (select coalesce(-sum(amount_inc_vat), 0) taken
    from gridex_invoice_groups.single_credit_allocations where target_invoice_id = $1 and released_at is null) x where i.id = $1`, [target])
  await silently(`update public.invoice_export_items set status = 'sent' where id = $1`, [itemOf(target)])
}
const pay = (target: string) => db.query(`update public.customer_invoices set status = 'paid', paid_at = now() where id = $1`, [target])
const cancelInvoice = async (target: string) => {
  await db.query(`update public.customer_invoices set status = 'cancelled' where id = $1`, [target])
  await silently(`update public.invoice_export_items set status = 'cancelled' where id = $1`, [itemOf(target)])
}
async function withdraw(target: string) {
  await silently(`update public.customer_contracts set status = 'cancelled' where id = $1`, [target])
  await insertFixture(db, 'public.customer_cases', { id: next(), company_id: company, customer_id: customer, customer_contract_id: target, case_type: 'withdrawal', status: 'resolved', title: 'Ånger', withdrawal_requested_at: '2026-12-15T10:00:00Z',
    metadata: { withdrawalDecision: { id: next(), decision: 'valid', decidedBy: staff } }, ...at })
  return value<Json | null>('gridex_billing_source.refund_withdrawn_contract_v1($1,$2,$3)', [company, target, staff])
}
const decide = (refund: string, status: 'paid' | 'cancelled') => db.query(`update public.customer_refunds set status = $2, paid_on = case when $2 = 'paid' then current_date end, decided_by = $3, decided_by_label = 'Anna', decided_at = clock_timestamp(),
  decision_note = 'Beslut' where id = $1`, [refund, status, staff])
const reopen = async (refund: string, o: { actor?: string; note?: string; owner?: string } = {}) => (await asRole<{ r: Json }>(db, 'service_role', 'select public.gridex_reopen_customer_refund_v1($1,$2,$3,$4,$5) r',
  [company, o.owner ?? customer, refund, o.actor ?? staff, o.note ?? 'Kunden hörde av sig']))[0].r
/** The refusal, with the transaction usable afterwards. */
async function refusal(work: () => Promise<unknown>): Promise<string | null> {
  await db.exec('savepoint attempt')
  try { await work(); return null } catch (error) {
    await db.exec(`rollback to savepoint attempt; reset role; select set_config('request.jwt.claims', '', false)`)
    return (error as Error).message
  }
}
const refunds = async () => (await rows<{ id: string; amount: number; status: string }>('select id, amount_inc_vat::float amount, status from public.customer_refunds where customer_id = $1 order by created_at, id', [customer]))
const amounts = async () => (await refunds()).map(r => `${r.amount} ${r.status}`)
const states = async () => (await asRole<{ remaining_inc_vat: string; deduction_state: string }>(db, 'service_role', 'select * from public.gridex_customer_credit_balance_v2($1,$2)', [company, customer]))
  .map(r => `${Number(r.remaining_inc_vat)} ${r.deduction_state}`)

beforeAll(async () => {
  db = await createWaveDatabase()
  for (const [file, table] of [['20261001070000_ediel_finance_copy_class_retention.sql', 'finance_class_catalog'], ['20261001071000_ediel_invoice_file_copy_class_retention.sql', 'invoice_file_catalog']]) {
    await db.exec(new RegExp(`INSERT INTO gridex_ediel_retention\\.${table} VALUES[\\s\\S]*?;`).exec(readMigration(file))![0])
  }
  await insertFixture(db, 'public.companies', { id: company, name: 'Bolag', slug: 'bolag', status: 'active', is_active: true, is_paused: false })
  await insertFixture(db, 'public.customers', { id: customer, company_id: company, customer_type: 'private', status: 'active' })
  await insertFixture(db, 'auth.users', { id: staff, email: 'staff@example.test' })
  await db.exec(`create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable security definer set search_path = pg_catalog as
    $$ select p_company_id = '${company}' and p_actor_user_id = '${staff}' and p_permission = 'billing_adjustment.full_credit_decide' $$`)
}, 300000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec('begin') })
afterEach(async () => { await db.exec('rollback; reset role; set session_replication_role = origin') })

describe('refund and credit amounts', () => {
  it('a credit from another contract that was deducted on the withdrawn invoice goes back to the customer', async () => {
    await contract(oldContract, 'terminated'); await contract(newContract, 'active')
    await creditNote(await invoice(oldContract, 1000, { status: 'paid' }), 200)
    const target = await invoice(newContract, 1000, { status: 'draft' })
    await send(target); await pay(target)
    expect((await rows('select amount_to_pay_inc_vat::float to_pay from public.customer_invoices where id = $1', [target]))[0].to_pay).toBe(800)
    expect(await withdraw(newContract)).toMatchObject({ amountIncVat: '1000.00' })
  })

  it('a withdrawn invoice that was covered by a credit alone gives the credit back', async () => {
    await contract(oldContract, 'terminated'); await contract(newContract, 'active')
    await creditNote(await invoice(oldContract, 1000, { status: 'paid' }), 400)
    await send(await invoice(newContract, 400, { status: 'draft' }))
    expect(await withdraw(newContract)).toMatchObject({ amountIncVat: '400.00' })
  })

  it('a credit used on a consolidated invoice is not paid out a second time', async () => {
    await contract(oldContract, 'active'); await contract(newContract, 'active')
    await creditNote(await invoice(oldContract, 1000, { status: 'paid' }), 200)
    const consolidated = await invoice(newContract, 800, { status: 'draft', also: oldContract })
    await send(consolidated); await pay(consolidated)
    await withdraw(oldContract)
    expect(await amounts()).toEqual(['800 open'])
    await creditNote(consolidated, 300)
    expect(await amounts()).toEqual(['800 open', '300 open'])
  })

  it('a part released after the rest was paid out is paid out as well, once', async () => {
    await contract(oldContract, 'terminated')
    await creditNote(await invoice(oldContract, 1000, { status: 'paid' }), 500)
    const target = await invoice(oldContract, 200, { status: 'draft' })
    await send(target)
    await job()
    await decide((await refunds())[0].id, 'paid')
    expect(await amounts()).toEqual(['300 paid'])
    await cancelInvoice(target)
    expect(await states()).toEqual(['200 no_upcoming_invoice'])
    expect(await job()).toBe(1)
    expect(await amounts()).toEqual(['300 paid', '200 open'])
    expect(await job()).toBe(0)
  })

  it('a part released while the rest is being paid out follows when that is decided', async () => {
    for (const [decision, after] of [['paid', ['300 paid', '200 open']], ['cancelled', ['300 cancelled']]] as const) {
      await db.exec('savepoint decision')
      await contract(oldContract, 'terminated')
      await creditNote(await invoice(oldContract, 1000, { status: 'paid' }), 500)
      const target = await invoice(oldContract, 200, { status: 'draft' })
      await send(target)
      await job()
      await cancelInvoice(target)
      expect(await job()).toBe(0)
      await decide((await refunds())[0].id, decision)
      await job()
      expect(await amounts()).toEqual(after)
      await db.exec('rollback to savepoint decision')
    }
  })

  it('a cancelled refund stays cancelled until a payment is registered', async () => {
    await contract(oldContract, 'terminated')
    const unpaid = await invoice(oldContract, 1000)
    await creditNote(unpaid, 1000)
    expect(await job()).toBe(1)
    await decide((await refunds())[0].id, 'cancelled')
    expect([await job(), await job()]).toEqual([0, 0])
    expect(await amounts()).toEqual(['1000 cancelled'])
    await pay(unpaid)
    expect([await job(), await job()]).toEqual([1, 0])
    expect(await amounts()).toEqual(['1000 cancelled', '1000 open'])
  })

  it('a refund on a withdrawn contract does not lock a credit note on another invoice', async () => {
    await contract(oldContract, 'cancelled'); await contract(newContract, 'active')
    const paid = await invoice(oldContract, 1000, { status: 'paid' }), unpaid = await invoice(oldContract, 1000)
    await withdraw(oldContract)
    await creditNote(paid, 100)
    const credit = await creditNote(unpaid, 100)
    expect(await amounts()).toEqual(['1000 open'])
    expect((await deductions(await invoice(newContract, 2000, { status: 'draft' }))).map(d => d.creditNoteId)).toEqual([credit])
  })

  it('a manual compensation stays with the customer when the contract is withdrawn', async () => {
    await contract(oldContract, 'active')
    await invoice(oldContract, 800, { status: 'paid', compensation: 200 })
    expect(await withdraw(oldContract)).toMatchObject({ amountIncVat: '1000.00' })
  })

  it('an invoice up to the last invoiced day is the final one, although the supply ended later', async () => {
    await contract(oldContract, 'terminated')
    await invoice(oldContract, 1000, { status: 'paid', over: { period_start: '2026-12-01', period_end: '2026-12-10' } })
    const period = next()
    await insertFixture(db, 'public.customer_supply_periods', { id: period, company_id: company, customer_id: customer, metering_point_id: next(), customer_contract_id: oldContract, contract_id: oldContract, status: 'ended',
      start_date: '2026-01-01', end_date: '2026-12-10', actual_end_date: '2026-12-12', metadata: {}, ...at })
    expect((await rows(`select gridex_billing_source.final_invoice_billing_end_v1(p)->>'last_day' last_day from public.customer_supply_periods p where p.id = $1`, [period]))[0].last_day).toBe('2026-12-10')
    expect(await value<boolean>('gridex_invoice_groups.contract_has_upcoming_invoice_v1($1,$2)', [company, oldContract])).toBe(false)
    expect(await value<boolean>(`gridex_invoice_groups.manual_line_contract_finished_v1($1,$2,$3,'2028-01-01')`, [company, customer, oldContract])).toBe(true)
  })
})

describe('a cancelled refund can be opened again', () => {
  it('on a paid invoice, once, by staff with the right, with a reason and in the log', async () => {
    await contract(oldContract, 'terminated')
    await creditNote(await invoice(oldContract, 1000, { status: 'paid' }), 500)
    await job()
    const refund = (await refunds())[0].id
    await decide(refund, 'cancelled')
    await db.query(`update public.customer_operation_tasks set status = 'cancelled' where task_type = 'customer_refund'`)
    expect(await refusal(() => reopen(refund, { actor: customer }))).toBe('customer_refund_forbidden')
    expect(await refusal(() => reopen(refund, { note: ' ' }))).toBe('customer_refund_input_invalid')
    expect(await refusal(() => reopen(refund, { owner: id(8) }))).toBe('customer_refund_source_missing')
    expect(await reopen(refund)).toEqual({ refundId: refund, status: 'open', amountIncVat: '500.00', existing: false })
    expect(await reopen(refund)).toEqual({ refundId: refund, status: 'open', amountIncVat: '500.00', existing: true })
    expect(await rows(`select old_values->>'note' was, metadata->>'note' note, actor_user_id actor from public.audit_logs where action = 'customer_refund.reopened'`)).toEqual([{ was: 'Beslut', note: 'Kunden hörde av sig', actor: staff }])
    expect(await rows(`select status, title from public.customer_operation_tasks where task_type = 'customer_refund'`)).toEqual([{ status: 'open', title: 'Betala tillbaka 500,00 kr till kunden' }])
    expect(await job()).toBe(0)
    await decide(refund, 'paid')
    expect(await refusal(() => reopen(refund))).toBe('customer_refund_state_changed')
  })

  it('with what is left after a deduction, and not at all when everything is used', async () => {
    await contract(oldContract, 'terminated')
    await creditNote(await invoice(oldContract, 1000, { status: 'paid' }), 500)
    await job()
    const refund = (await refunds())[0].id
    await decide(refund, 'cancelled')
    await contract(newContract, 'active')
    await send(await invoice(newContract, 200, { status: 'draft' }))
    await db.exec('savepoint part')
    expect(await reopen(refund)).toMatchObject({ amountIncVat: '300.00' })
    await db.exec('rollback to savepoint part')
    await send(await invoice(newContract, 900, { status: 'draft' }))
    expect(await refusal(() => reopen(refund))).toBe('customer_refund_nothing_left')
    expect(await amounts()).toEqual(['500 cancelled'])
  })

  it('after a withdrawal, only for its own invoices and never twice with a refund of a credit note', async () => {
    await contract(oldContract, 'active')
    const first = await invoice(oldContract, 1000, { status: 'paid' })
    await withdraw(oldContract)
    await decide((await refunds())[0].id, 'cancelled')
    const second = await invoice(oldContract, 300)
    await pay(second)
    await decide((await refunds())[1].id, 'cancelled')
    await creditNote(first, 200)
    expect(await amounts()).toEqual(['1000 cancelled', '300 cancelled', '200 open'])
    const [whole, later] = await refunds()
    expect(await reopen(whole.id)).toMatchObject({ amountIncVat: '800.00' })
    expect(await reopen(later.id)).toMatchObject({ amountIncVat: '300.00' })
  })

  it('for a credit note whose amount was left out when the rest of the withdrawn invoice was paid back', async () => {
    await contract(oldContract, 'cancelled')
    const bill = await invoice(oldContract, 800)
    await creditNote(bill, 250)
    await job()
    await withdraw(oldContract)
    await pay(bill)
    expect(await amounts()).toEqual(['250 open', '550 open'])
    const [credit] = await refunds()
    await decide(credit.id, 'cancelled')
    expect(await reopen(credit.id)).toMatchObject({ amountIncVat: '250.00' })
  })

  it('for a manual line that fitted on no invoice', async () => {
    const line = next(), refund = next()
    await contract(oldContract, 'terminated')
    await insertFixture(db, 'gridex_invoice_groups.manual_invoice_lines', { id: line, company_id: company, customer_id: customer, customer_contract_id: oldContract, request_key: next(), kind: 'compensation', description: 'Avbrottsersättning', amount_ex_vat: -80, vat_rate: 0.25,
      reason: 'Avbrott', status: 'refunded', created_by: staff, created_by_label: 'Anna', created_at: at.created_at, decided_by: id(4), decided_by_label: 'Bo', decided_at: at.created_at })
    await insertFixture(db, 'public.customer_refunds', { id: refund, company_id: company, customer_id: customer, contract_id: oldContract, source_type: 'manual_invoice_line', source_id: line, amount_inc_vat: 100, currency: 'SEK', reason: 'Ersättning', invoice_ids: [], credit_note_ids: [],
      status: 'cancelled', created_at: at.created_at, decided_by: staff, decided_by_label: 'Anna', decided_at: at.created_at, decision_note: 'Fel' })
    expect(await reopen(refund)).toMatchObject({ amountIncVat: '100.00', existing: false })
    expect(await rows(`select count(*)::int n from public.customer_operation_tasks where task_type = 'customer_refund' and status = 'open'`)).toEqual([{ n: 1 }])
  })
})

/** mulberry32: the same seed gives the same chain. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

describe('any chain keeps the customer\'s money', () => {
  // The test's own book: what was invoiced and which contracts are withdrawn. Money moved is read from the system.
  type Bill = { key: string; amount: number; contracts: string[]; compensation: number; credited: number; state: 'draft' | 'sent' | 'paid' | 'cancelled' }
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)

  async function chain(seed: number, steps: number) {
    const rnd = random(seed), pick = <T,>(list: T[]): T | undefined => list[Math.floor(rnd() * list.length)]
    const contracts = new Map<string, 'active' | 'ended' | 'withdrawn'>([[oldContract, 'active']])
    const bills: Bill[] = [], log: string[] = []
    const name = (bill: Bill) => bill.key.slice(-3)
    await contract(oldContract, 'active')

    const actions: Record<string, () => Promise<string | null>> = {
      bill: async () => {
        const owner = pick([...contracts].filter(([, s]) => s === 'active').map(([k]) => k))
        if (!owner) return null
        const also = rnd() < 0.3 ? pick([...contracts.keys()].filter(k => k !== owner && contracts.get(k) !== 'withdrawn')) : undefined
        const compensation = !also && rnd() < 0.3 ? 50 : 0, amount = 100 * (1 + Math.floor(rnd() * 10))
        const key = await invoice(owner, amount, { status: 'draft', also, compensation })
        await send(key)
        bills.push({ key, amount, contracts: also ? [owner, also] : [owner], compensation, credited: 0, state: 'sent' })
        return `faktura ${key.slice(-3)} ${amount}${also ? ' samling' : ''}${compensation ? ' med ersättning 50' : ''}`
      },
      pay: async () => {
        const bill = pick(bills.filter(b => b.state === 'sent'))
        if (!bill || await toPay(bill) === 0) return null
        await pay(bill.key); bill.state = 'paid'
        return `betala ${name(bill)}`
      },
      credit: async () => {
        const bill = pick(bills.filter(b => (b.state === 'sent' || b.state === 'paid') && b.credited < b.amount))
        if (!bill) return null
        const left = bill.amount - bill.credited, amount = rnd() < 0.4 ? left : Math.min(left, 50 * (1 + Math.floor(rnd() * 6)))
        await creditNote(bill.key, amount); bill.credited += amount
        return `kreditera ${name(bill)} ${amount}`
      },
      cancelBill: async () => {
        const bill = pick(bills.filter(b => b.state === 'sent' && b.credited === 0))
        if (!bill || (bill.contracts.length === 1 && contracts.get(bill.contracts[0]) === 'withdrawn' && await toPay(bill) === 0)) return null
        await cancelInvoice(bill.key); bill.state = 'cancelled'
        return `makulera ${name(bill)}`
      },
      withdraw: async () => {
        const target = pick([...contracts].filter(([, s]) => s !== 'withdrawn').map(([k]) => k))
        if (!target) return null
        await withdraw(target); contracts.set(target, 'withdrawn')
        return `ångra ${target.slice(-2)}`
      },
      change: async () => {
        const current = [...contracts].find(([, s]) => s === 'active')?.[0], fresh = [newContract, thirdContract].find(k => !contracts.has(k))
        if (!current && !fresh) return null
        if (current) { await silently(`update public.customer_contracts set status = 'terminated' where id = $1`, [current]); contracts.set(current, 'ended') }
        if (!fresh || rnd() < 0.3) return `avsluta ${current?.slice(-2)}`
        await contract(fresh, 'active'); contracts.set(fresh, 'active')
        return `byt till ${fresh.slice(-2)}`
      },
      payOut: async () => {
        const refund = pick((await refunds()).filter(r => r.status === 'open'))
        if (!refund) return null
        await decide(refund.id, 'paid')
        return `betala ut ${refund.amount}`
      },
      decline: async () => {
        const refund = pick((await refunds()).filter(r => r.status === 'open'))
        if (!refund) return null
        await decide(refund.id, 'cancelled')
        const before = (await refunds()).length
        await job()
        expect((await refunds()).length, `seed ${seed}: ${log.join(', ')}, avbryt ${refund.amount} -> skapad på nytt`).toBe(before)
        return `avbryt ${refund.amount}`
      },
      reopen: async () => {
        const refund = pick((await refunds()).filter(r => r.status === 'cancelled'))
        return refund ? `öppna ${refund.amount}${await openAgain(refund.id) ? ' nekas' : ''}` : null
      },
    }
    const openAgain = async (refund: string) => {
      const refused = await refusal(() => reopen(refund))
      if (refused) expect(['customer_refund_nothing_left', 'customer_refund_already_open'], `seed ${seed}: ${log.join(', ')}`).toContain(refused)
      return refused
    }
    const toPay = async (bill: Bill) => bill.amount - (await rows<{ taken: number }>(`select coalesce(-sum(amount_inc_vat), 0)::float taken from gridex_invoice_groups.single_credit_allocations
      where target_invoice_id = $1 and released_at is null`, [bill.key]))[0].taken

    const waitingParts = async () => (await rows<{ left: number }>(`select coalesce(sum(greatest(-n.amount_inc_vat
        + coalesce((select sum(a.amount_inc_vat) from gridex_invoice_groups.single_credit_allocations a where a.credit_note_id = n.id and a.released_at is null), 0)
        - (select sum(r.amount_inc_vat) from public.customer_refunds r where r.source_id = n.id and r.status <> 'cancelled'), 0)), 0)::float "left"
      from gridex_invoice_groups.single_credit_notes n where exists (select from public.customer_refunds r where r.source_id = n.id and r.source_type = 'credit_note' and r.status = 'open')`))[0].left

    /** Paid minus what the customer is to stand for, where an unpaid invoice is still to be paid. */
    async function entitled() {
      let total = 0
      for (const bill of bills.filter(b => b.state !== 'cancelled')) {
        const owed = await toPay(bill), settled = bill.state === 'paid' || owed === 0
        const withdrawn = settled && bill.contracts.length === 1 && contracts.get(bill.contracts[0]) === 'withdrawn'
        total += owed - (withdrawn ? -bill.compensation : bill.amount - bill.credited)
      }
      return total
    }

    async function balanced(noneDeclined = false) {
      await db.exec('savepoint probe')
      const probe = await invoice(oldContract, 1_000_000, { status: 'draft' })
      const deductible = sum((await deductions(probe)).map(d => -Number(d.amountIncVat)))
      await db.exec('rollback to savepoint probe')
      const all = await refunds()
      const live = sum(all.filter(r => r.status !== 'cancelled').map(r => r.amount)), declined = sum(all.filter(r => r.status === 'cancelled').map(r => r.amount))
      const expected = await entitled(), context = `seed ${seed}: ${log.join(', ')} -> ska ha ${expected}, återbetalas ${live}, dras av ${deductible}, avbrutet ${declined}`
      // One refund at a time for a credit note: a part released meanwhile is paid out when the open one is decided.
      const waiting = await waitingParts()
      expect(live + deductible + waiting, `${context}: för mycket`).toBeLessThanOrEqual(expected)
      // What staff declined is theirs to decide; nothing else may be missing.
      expect(live + deductible + waiting + (noneDeclined ? 0 : declined), `${context}: borttappat`).toBeGreaterThanOrEqual(expected)
    }

    for (let step = 0; step < steps; step++) {
      const weights = ['bill', 'bill', 'bill', 'pay', 'pay', 'pay', 'credit', 'credit', 'credit', 'cancelBill', 'cancelBill', 'withdraw', 'change', 'payOut', 'payOut', 'decline', 'reopen']
      const done = await actions[pick(weights)!]()
      if (!done) continue
      log.push(done)
      await job()
      expect(await job(), `seed ${seed}: ${log.join(', ')} -> jobbet är inte färdigt`).toBe(0)
      await balanced()
    }
    // Every cancelled refund is opened again: then all the money is accounted for without what staff declined.
    for (const refund of (await refunds()).filter(r => r.status === 'cancelled')) await openAgain(refund.id)
    await job()
    log.push('öppna alla')
    await balanced(true)
    // Everything open is paid out: then nothing may be waiting, and nothing is paid twice.
    for (let round = 0; round < 10; round++) {
      const open = (await refunds()).filter(r => r.status === 'open')
      if (!open.length) break
      for (const refund of open) await decide(refund.id, 'paid')
      await job()
    }
    expect((await refunds()).filter(r => r.status === 'open')).toEqual([])
    log.push('betala ut allt')
    expect(await waitingParts()).toBe(0)
    await balanced(true)
    return log
  }

  const seeds = Array.from({ length: Number(process.env.LEDGER_SEEDS ?? 60) }, (_, n) => Number(process.env.LEDGER_FROM ?? 1) + n)
  it('over random chains', async () => {
    const used = new Set<string>()
    // 165: a released part while the rest is being paid out. 5823: a cancelled part of a withdrawn invoice.
    for (const seed of [...seeds, 165, 5823]) {
      await db.exec('savepoint chain')
      for (const line of await chain(seed, 14)) used.add(line.split(' ')[0])
      await db.exec('rollback to savepoint chain')
    }
    expect([...used].sort()).toEqual(['avbryt', 'avsluta', 'betala', 'byt', 'faktura', 'kreditera', 'makulera', 'ångra', 'öppna'])
  }, 600000)
})
