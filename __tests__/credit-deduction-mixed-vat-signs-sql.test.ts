// A credited compensation at 0 % VAT makes one VAT group of the credit note positive: the customer still gets exactly the
// net on the next invoices, never twice (20261224998000). Complete schema; commands commit as service_role.
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { invoiceFileCreditSection } from '@/lib/billing/invoiceFileExport'
import { parseCapwayCreditDeductions } from '@/lib/integrations/billing/capway/creditDeductions'
import { capwayCreditDebtRows } from '@/lib/integrations/billing/capway/payloadBuilder'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'

vi.mock('server-only', () => ({}))
const BEFORE = ['20261224282000_capway_credit_note_deduction_on_next_invoice.sql', '20261224330000_capway_credit_partial_carry_forward.sql', '20261224331000_capway_credit_release_on_cancel.sql',
  '20261224332000_invoice_credit_deduction_amount_to_pay.sql', '20261224380000_credit_note_capped_at_amount_to_pay.sql', '20261224381000_customer_credit_balance_read.sql',
  '20261224641000_invoice_file_credit_deduction.sql', '20261224660000_credit_deduction_all_delivery_paths.sql', '20261224690000_manual_credit_deduction_approval.sql',
  '20261224890300_consolidated_invoice_legal_information.sql', '20261224890400_single_credit_note_preview_and_read.sql', '20261224890500_credit_guards_run_as_owner.sql',
  '20261224890700_group_invoice_credit_notes.sql', '20261224891000_mixed_invoice_file_individual_rows_and_credit.sql']
const id = (n: number) => `89230000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const [company, customer, actor] = [1, 2, 3].map(id)
type Json = Record<string, unknown>
type Line = [ex: number, vatRate: number]
type Deduction = { creditNumber: string; amountIncVat: string; remainingAfterIncVat: string; rows: Array<{ rowReference: string; vatRate: string; amountExVat: string; vatAmount: string }> }

let db: PGlite, next = 0x1000
const rows = async <R = Json>(sql: string, args: unknown[] = []) => (await db.query<R>(sql, args)).rows
async function insert(table: string, value: Json) {
  const columns = Object.keys(value).map(key => `"${key}"`).join(',')
  await db.query(`insert into ${table}(${columns}) select ${columns} from jsonb_populate_record(null::${table}, $1::jsonb)`, [JSON.stringify(value)])
}
async function fixture(work: () => Promise<void>) {
  await db.exec('set session_replication_role = replica')
  try { await work() } finally { await db.exec('set session_replication_role = origin') }
}
async function service<R = Json>(sql: string, args: unknown[] = []): Promise<R> {
  await db.exec(`select set_config('request.jwt.claims', '{"role":"service_role"}', false); set role service_role`)
  try { return (await rows<{ r: R }>(`select ${sql} r`, args))[0].r } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false)`) }
}
const stamps = { created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' }
const ore = (value: number | string) => Math.round(Number(value) * 100)
const vatOf = ([ex, rate]: Line) => Math.round(ex * rate * 100) / 100

/** An ordinary invoice with stored lines: sent and charged, or a draft on its way out. */
async function invoice(contract: string, lines: Line[], sent = false) {
  const key = id(next += 1), item = id(next += 1)
  const ex = lines.reduce((sum, line) => sum + ore(line[0]), 0) / 100, vat = lines.reduce((sum, line) => sum + ore(vatOf(line)), 0) / 100
  await fixture(async () => {
    await insert('public.invoice_export_items', { id: item, company_id: company, customer_id: customer, export_run_id: id(4), provider: 'file_export', environment: 'production', status: sent ? 'sent' : 'pending', metadata: {}, ...stamps })
    await insert('public.customer_invoices', { id: key, company_id: company, customer_id: customer, customer_contract_id: contract, invoice_export_item_id: item, source_system: 'manual', currency: 'SEK', status: sent ? 'sent' : 'draft',
      invoice_reference: `S-${next}`, partner_invoice_reference: `P-${next}`, ...(sent ? { invoice_number: `S-${next}`, issued_at: '2026-11-02T08:00:00Z', due_date: '2026-11-30' } : {}), amount_ex_vat: ex, vat_amount: vat, amount_inc_vat: (ore(ex) + ore(vat)) / 100, metadata: {}, ...stamps })
    for (const [index, line] of lines.entries()) await insert('public.customer_invoice_lines', { id: id(next += 1), company_id: company, customer_id: customer, invoice_id: key, line_type: line[0] < 0 ? 'manual_compensation' : 'energy',
      description: line[0] < 0 ? 'Ersättning' : 'Elhandel', sort_order: index, vat_rate: line[1], amount_ex_vat: line[0], vat_amount: vatOf(line), amount_inc_vat: (ore(line[0]) + ore(vatOf(line))) / 100, metadata: {}, created_at: stamps.created_at })
  })
  return { id: key, item, amount: (ore(ex) + ore(vat)) / 100 }
}
const credit = (target: string, lines: unknown = null) => service<{ amountIncVat: string; originalStatus: string; remainingAmountIncVat: string }>(`public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,'Fel pris',$5)`,
  [company, target, actor, `mixed-sign-${next += 1}`, lines && JSON.stringify(lines)])
const derive = (target: string) => service<Deduction[]>(`public.gridex_invoice_file_credit_deductions_v2($1,$2,'file_export')`, [company, target])
/** The invoice is put in a file, as the export does it: the trigger settles the deduction. */
async function deliver(target: { id: string; item: string; amount: number }) {
  const deductions = await derive(target.id), file = id(next += 1)
  await insert('public.invoice_export_files', { id: file, company_id: company, billing_month: '2026-12', environment: 'production', row_count: 1, total_inc_vat: target.amount,
    rows: [{ invoice_export_item_id: target.item, amount_inc_vat: target.amount, ...invoiceFileCreditSection(deductions, target.amount) }], rows_sha256: 'c'.repeat(64), created_by: actor, created_at: stamps.created_at })
  await db.query('update public.invoice_export_items set export_file_id=$2 where id=$1', [target.item, file])
  const stored = (await rows<{ d: string | null; p: string | null }>('select credit_deducted_inc_vat::text d, amount_to_pay_inc_vat::text p from public.customer_invoices where id=$1', [target.id]))[0]
  return { deductions, deducted: Number(stored.d ?? 0), toPay: stored.p === null ? target.amount : Number(stored.p) }
}
const settled = (contract: string) => rows<{ rate: string; ex: string; vat: string }>(`select a.vat_rate::text rate, sum(a.amount_ex_vat)::text ex, sum(a.vat_amount)::text vat from gridex_invoice_groups.single_credit_allocations a
  join public.customer_invoices i on i.id = a.original_invoice_id where i.customer_contract_id=$1 and a.released_at is null group by a.vat_rate order by a.vat_rate`, [contract])
const contractId = () => id(next += 1)

beforeAll(async () => {
  db = await createFullCanonicalDatabase()
  await db.exec('set check_function_bodies = on')
  for (const file of BEFORE) await db.exec(readMigration(file))
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_proc p on p.oid = t.tgfoid
    where p.proname = 'capture_v1' and p.pronamespace = 'gridex_correction_process'::regnamespace`)
  for (const [file, table] of [['20261001070000_ediel_finance_copy_class_retention.sql', 'finance_class_catalog'], ['20261001071000_ediel_invoice_file_copy_class_retention.sql', 'invoice_file_catalog']])
    await db.exec(new RegExp(`INSERT INTO gridex_ediel_retention\\.${table} VALUES[\\s\\S]*?;`).exec(readMigration(file))![0])
  await db.exec(`create or replace function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text) returns boolean language sql stable as $$ select p_actor_user_id='${actor}' and p_company_id='${company}' $$`)
  // The predecessor under another name, to compare with.
  await db.exec(`do $do$ begin execute replace(pg_get_functiondef('gridex_invoice_groups.provider_credit_deductions_v1(uuid,uuid,text)'::regprocedure), 'provider_credit_deductions_v1(', 'fixture_predecessor('); end $do$`)
  await fixture(async () => {
    await insert('public.companies', { id: company, name: 'Testel', status: 'active', is_active: true, is_paused: false })
    await insert('public.customers', { id: customer, company_id: company, status: 'active', metadata: {} })
  })
}, 300_000)
afterAll(() => db?.close())

describe('a credit note with a compensation at 0 % VAT', () => {
  const lines: Line[] = [[400, 0.25], [-60, 0]]
  it('was never deducted before: the customer got nothing', async () => {
    const contract = contractId(), original = await invoice(contract, lines, true)
    expect((await credit(original.id)).amountIncVat).toBe('-440.00')
    expect(await derive((await invoice(contract, [[400, 0.25]])).id)).toEqual([])
    await db.exec(readMigration('20261224998000_credit_deduction_with_mixed_vat_signs.sql'))
  })

  it('is deducted with exactly its net, each VAT rate by itself, and only once', async () => {
    const contract = contractId(), original = await invoice(contract, lines, true)
    await credit(original.id)
    const first = await deliver(await invoice(contract, [[400, 0.25]]))
    expect(first).toMatchObject({ deducted: 440, toPay: 60, deductions: [{ amountIncVat: '-440.00', remainingAfterIncVat: '0.00',
      rows: [{ vatRate: '0', amountExVat: '60.00', vatAmount: '0.00' }, { vatRate: '0.25', amountExVat: '-400.00', vatAmount: '-100.00' }] }] })
    expect(await deliver(await invoice(contract, [[400, 0.25]]))).toMatchObject({ deducted: 0, toPay: 500, deductions: [] })
    const shown = await service<Array<Json>>(`(select jsonb_agg(to_jsonb(b)) from public.gridex_customer_credit_balance_v2($1,$2) b)`, [company, customer])
    expect(shown.find(note => note.original_invoice_id === original.id)).toMatchObject({ deduction_state: 'automatic', remaining_inc_vat: 0 })
  })

  it('is carried to the next invoice when the first is too small, and comes back when an invoice is cancelled', async () => {
    const contract = contractId()
    await credit((await invoice(contract, lines, true)).id)
    const small = await invoice(contract, [[80, 0.25]])
    expect(await deliver(small)).toMatchObject({ deducted: 100, toPay: 0 })
    const second = await invoice(contract, [[160, 0.25]])
    expect(await deliver(second)).toMatchObject({ deducted: 200, toPay: 0 })
    await db.query(`update public.customer_invoices set status='cancelled' where id=$1`, [small.id])
    // What the cancelled invoice took, the compensation taken back included, is open again: 440 - 200.
    expect(await deliver(await invoice(contract, [[400, 0.25]]))).toMatchObject({ deducted: 240, toPay: 260 })
    expect(await settled(contract)).toEqual([{ rate: '0', ex: '60.00', vat: '0.00' }, { rate: '0.25', ex: '-400.00', vat: '-100.00' }])
  })

  it('gives the payload and the wire check of the invoice partner the same rows', async () => {
    const contract = contractId()
    await credit((await invoice(contract, lines, true)).id)
    const target = await invoice(contract, [[400, 0.25]])
    await fixture(async () => { await db.query(`update public.invoice_export_items set provider='capway_aptic' where id=$1`, [target.item]) })
    const debtRows = capwayCreditDebtRows(parseCapwayCreditDeductions(await service('public.gridex_capway_credit_deductions_v2($1,$2)', [company, target.id])))
    expect(debtRows.map(row => [row.rowPrincipalAmount, row.vatAmount])).toEqual([[60, 0], [-400, -100]])
    const wire = (credits: typeof debtRows) => JSON.stringify([{ debts: [{ originalPrincipal: 400 + credits.reduce((s, r) => s + (r.rowPrincipalAmount ?? 0), 0), originalVat: 100 + credits.reduce((s, r) => s + (r.vatAmount ?? 0), 0),
      debtRows: [{ rowReference: '1', itemNetAmount: 400, rowPrincipalAmount: 400, vatAmount: 100, includingVAT: false }, ...credits] }] }])
    const check = (body: string) => rows('select gridex_invoice_groups.capway_credit_wire_deductions_v1($1,$2,$3)', [company, target.id, body])
    await expect(check(wire(debtRows))).resolves.toHaveLength(1)
    await expect(check(wire(debtRows.slice(1)))).rejects.toThrow('capway_credit_deduction_changed')
  })

  it('cannot be settled beyond the note, nor raise what the customer pays', async () => {
    const contract = contractId(), original = await invoice(contract, lines, true)
    await credit(original.id)
    const target = await invoice(contract, [[400, 0.25]])
    const note = (await rows<{ id: string; n: string }>('select id, credit_number n from gridex_invoice_groups.single_credit_notes where original_invoice_id=$1', [original.id]))[0]
    const allocate = (rate: number, ex: number, vat: number) => insert('gridex_invoice_groups.single_credit_allocations', { id: id(next += 1), company_id: company, credit_note_id: note.id, original_invoice_id: original.id, vat_rate: rate,
      row_reference: `${note.n}-1`, target_invoice_id: target.id, target_item_id: target.item, dispatch_entry_id: id(5), amount_ex_vat: ex, vat_amount: vat, amount_inc_vat: ex + vat, allocated_at: stamps.created_at })
    await expect(allocate(0, 60, 0)).rejects.toThrow(/credit_allocation_must_reduce_invoice|customer_invoices_credit_deduction_check/)
    for (const [rate, ex, vat] of [[0.25, -390, -101], [0.25, -400.01, -99], [0, -1, 0], [0.12, -1, 0]]) await expect(allocate(rate, ex, vat), `${rate} ${ex}`).rejects.toThrow(/capway_credit_allocation_exceeds_note|customer_invoices_credit_deduction_check/)
  })
})

describe('every combination', () => {
  let seed = 20261222
  const random = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max }
  const amount = (max: number) => (random(max * 100) + 1) / 100
  it('gives the customer exactly the net of all credit notes, whatever the lines and invoices are', async () => {
    for (let round = 0; round < 8; round += 1) {
      const contract = contractId()
      let net = 0
      for (let n = 0; n <= random(2); n += 1) {
        const lines: Line[] = [[200 + amount(300), 0.25], [amount(40), 0.12], [-amount(90), 0], ...(random(2) ? [[-amount(60), 0.12] as Line] : [])]
        net -= ore((await credit((await invoice(contract, lines, true)).id)).amountIncVat)
      }
      let given = 0
      for (let n = 0; n < 9; n += 1) {
        const result = await deliver(await invoice(contract, [[n === 8 ? 5000 : amount(250) + 60, 0.25]]))
        expect(result.toPay).toBeGreaterThanOrEqual(0)
        // Nothing waits while the invoice still has something to pay.
        given += ore(result.deducted)
        if (given < net) expect(result.toPay, `round ${round}`).toBe(0)
      }
      expect(given, `round ${round}`).toBe(net)
      const notes = await rows(`select l.vat_rate::text rate, sum(l.amount_ex_vat)::text ex, sum(l.vat_amount)::text vat from gridex_invoice_groups.single_credit_note_lines l join public.customer_invoices i on i.id=l.original_invoice_id
        where i.customer_contract_id=$1 group by l.vat_rate order by l.vat_rate`, [contract])
      expect(await settled(contract)).toEqual(notes)
    }
  }, 120_000)

  it('deducts a credit note with only negative rows as before', async () => {
    for (let round = 0; round < 5; round += 1) {
      const contract = contractId()
      for (let n = 0; n <= random(3); n += 1) await credit((await invoice(contract, [[amount(300), 0.25], [amount(90), 0.12], [amount(30), 0]], true)).id)
      for (let n = 0; n < 3; n += 1) {
        const target = await invoice(contract, [[amount(200), 0.25]])
        const before = (await rows<{ r: unknown }>(`select gridex_invoice_groups.fixture_predecessor($1,$2,'file_export') r`, [company, target.id]))[0].r
        expect(await derive(target.id)).toEqual(before)
        await deliver(target)
      }
    }
  }, 120_000)
})

describe('crediting an invoice on which earlier credit notes were deducted', () => {
  const lineOf = async (invoiceId: string) => (await rows<{ id: string }>('select id from public.customer_invoice_lines where invoice_id=$1 order by sort_order limit 1', [invoiceId]))[0].id
  /** Invoice 1: 1 000 kr paid, 200 credited. Invoice 2: 500 kr with the 200 deducted, 300 to pay. */
  async function chain(creditedEx = 160) {
    const contract = contractId(), one = await invoice(contract, [[800, 0.25]], true)
    await credit(one.id, [{ line_id: await lineOf(one.id), amount_ex_vat: String(creditedEx) }])
    const two = await invoice(contract, [[300, 0.25], [100, 0.25]])
    const sent = await deliver(two)
    await fixture(async () => {
      await db.query(`update public.customer_invoices set status='sent', issued_at='2026-12-02T08:00:00Z', invoice_number='N-'||$2 where id=$1`, [two.id, String(next += 1)])
      await db.query(`update public.invoice_export_items set status='sent' where id=$1`, [two.item])
    })
    return { contract, one, two, sent }
  }

  it('gave 200 kr too little before', async () => {
    const { two, sent } = await chain()
    expect(sent).toMatchObject({ deducted: 200, toPay: 300 })
    expect(await credit(two.id)).toMatchObject({ amountIncVat: '-300.00' })
    await db.exec(readMigration('20261224998100_full_credit_of_invoice_with_deduction.sql'))
  })

  it('credits the whole invoice; the customer ends at exactly what was right, once', async () => {
    const { contract, two } = await chain()
    expect(await credit(two.id)).toMatchObject({ amountIncVat: '-500.00', originalStatus: 'credited', remainingAmountIncVat: '0.00' })
    // Paid 1 000 + 300, should have paid 800: 500 kr back, the old 200 is not opened again.
    expect(await deliver(await invoice(contract, [[1000, 0.25]]))).toMatchObject({ deducted: 500, toPay: 750 })
    expect(await deliver(await invoice(contract, [[1000, 0.25]]))).toMatchObject({ deducted: 0 })
    await expect(credit(two.id)).rejects.toThrow('single_invoice_credit_original_not_creditable')
  })

  it('credits parts up to the whole invoice, also when the deduction covered all of it', async () => {
    const { contract, two, sent } = await chain(400)
    expect(sent).toMatchObject({ deducted: 500, toPay: 0 })
    const line = await lineOf(two.id)
    expect(await credit(two.id, [{ line_id: line, amount_ex_vat: '240' }])).toMatchObject({ amountIncVat: '-300.00', originalStatus: 'sent', remainingAmountIncVat: '200.00' })
    await expect(credit(two.id, [{ line_id: line, amount_ex_vat: '60.01' }])).rejects.toThrow('single_invoice_credit_exceeds_remaining')
    expect(await credit(two.id)).toMatchObject({ amountIncVat: '-200.00', originalStatus: 'credited' })
    expect(await deliver(await invoice(contract, [[1000, 0.25]]))).toMatchObject({ deducted: 500 })
  })

  it('when the invoice partner credited its own claim, only the part that was never in the claim is deducted before staff approve', async () => {
    const { contract, two } = await chain()
    const issued = await credit(two.id) as unknown as { creditNoteId: string }
    await fixture(async () => { await db.query(`update public.invoice_export_items set status='credited' where id=$1`, [two.item]) })
    expect(await deliver(await invoice(contract, [[80, 0.25]]))).toMatchObject({ deducted: 100, toPay: 0 })
    expect(await deliver(await invoice(contract, [[1000, 0.25]]))).toMatchObject({ deducted: 100 })
    expect(await deliver(await invoice(contract, [[1000, 0.25]]))).toMatchObject({ deducted: 0 })
    await fixture(() => insert('gridex_invoice_groups.single_credit_deduction_approvals', { id: id(next += 1), company_id: company, credit_note_id: issued.creditNoteId, approved_by: actor, approved_by_label: 'Test', approved_at: stamps.created_at, reason: 'Kunden hade betalat' }))
    expect(await deliver(await invoice(contract, [[1000, 0.25]]))).toMatchObject({ deducted: 300 })
  })

  it('always leaves the customer at the invoices minus the credit notes, on the öre, in any chain', async () => {
    let seed = 998100
    const random = (max: number) => { seed = (seed * 48271) % 2147483647; return seed % max }
    for (let round = 0; round < 8; round += 1) {
      const contract = contractId(), sent: string[] = []
      let paid = 0, invoiced = 0, credited = 0
      for (let step = 0; step < 6; step += 1) {
        const target = await invoice(contract, [[(random(40_000) + 5_000) / 100, 0.25], [(random(4_000) + 1) / 100, 0.12], [-(random(1_000) + 1) / 100, 0]])
        const { toPay } = await deliver(target)
        await fixture(async () => {
          await db.query(`update public.customer_invoices set status='sent', issued_at=now(), invoice_number='N-'||$2 where id=$1`, [target.id, String(next += 1)])
          await db.query(`update public.invoice_export_items set status='sent' where id=$1`, [target.item])
        })
        paid += ore(toPay); invoiced += ore(target.amount); sent.push(target.id)
        const chosen = sent[random(sent.length)]
        const open = (await rows<{ s: string }>('select status s from public.customer_invoices where id=$1', [chosen]))[0].s === 'sent'
        if (!open || random(4) === 0) continue
        const note = random(2) ? await credit(chosen) : await credit(chosen, [{ line_id: await lineOf(chosen), amount_ex_vat: '10' }]).catch(() => null)
        if (note) credited -= ore(note.amountIncVat)
      }
      for (let last = 0; last < 2; last += 1) {
        const target = await invoice(contract, [[9_000, 0.25]])
        paid += ore((await deliver(target)).toPay); invoiced += ore(target.amount)
      }
      expect(paid, `round ${round}`).toBe(invoiced - credited)
    }
  }, 120_000)
})
