// finding: FK-02 (C3), owner decision B1d 2026-12-19
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { syntheticCapwaySeller } from './helpers/capwaySellerFixture'
import { buildCapwayInvoicePayload } from '@/lib/integrations/billing/capway/payloadBuilder'
import { parseCapwayCreditDeductions } from '@/lib/integrations/billing/capway/creditDeductions'

// FK-02: en kreditnota på en Capway-faktura dras av som negativa rader på kundens nästa
// Capway-faktura (samma bolag, kund, avtal och miljö). Tabellerna läses ur supabase/schema.sql
// och migrationen körs oförändrad. Den kanoniska reservationen v1 är en inspelande port: den
// prövas i sina egna tester, här prövas avdragslistan, wire-kontrollen och avräkningen.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261224282000_capway_credit_note_deduction_on_next_invoice.sql', 'utf8')

function table(qualified: string) {
  const escaped = qualified.replace('.', '\\.')
  const found = schema.match(new RegExp(`CREATE TABLE ${escaped} \\([\\s\\S]*?\\n\\);`))?.[0]
  if (!found) throw new Error('Missing captured table: ' + qualified)
  return found
}

const id = (value: number) => `32000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const companyA = id(1), companyB = id(2), actor = id(3)
const customerA = id(10), contractA = id(11), otherContract = id(12)
const sentOriginal = id(20), nextInvoice = id(21), laterInvoice = id(22), otherContractOriginal = id(23)
const fileOriginal = id(24), foreignOriginal = id(25), testOriginal = id(26)
const item = (invoice: string) => invoice.replace('-8000-0000000000', '-8000-0000000001')
const run = id(40)

let db: PGlite

async function as(role: string) { await db.query(`select set_config('fixture.role', $1, false)`, [role]) }

async function deductions(invoice = nextInvoice, company = companyA) {
  const result = await db.query<{ value: Array<Record<string, unknown>> }>(
    'select public.gridex_capway_credit_deductions_v1($1,$2) as value', [company, invoice])
  return result.rows[0].value
}

function creditRow(rowReference: string, net: number, vat: number) {
  return { rowReference, itemNetAmount: net, rowPrincipalAmount: net, includingVAT: false, vatAmount: vat, vatCode: 'SE25' }
}

function wire(rows: Array<Record<string, unknown>>, totals?: { principal: number; vat: number }) {
  const principal = totals?.principal ?? rows.reduce((sum, row) => sum + Number(row.rowPrincipalAmount), 0)
  const vat = totals?.vat ?? rows.reduce((sum, row) => sum + Number(row.vatAmount), 0)
  return JSON.stringify([{ externalReferenceCode: 'run-next', debts: [{
    originalPrincipal: Math.round(principal * 100) / 100, originalVat: Math.round(vat * 100) / 100, debtRows: rows }] }])
}

const energy = creditRow('energy-1', 400, 100)

async function reserve(body: string, invoice = nextInvoice) {
  const hash = createHash('sha256').update(body, 'utf8').digest('hex')
  const result = await db.query<{ entry: string }>(
    `select public.gridex_reserve_direct_capway_invoice_v2($1,$2,$3,$4,$5,$6,'production','2026-12-19T10:00:00Z',$7,
       'run-next',$8,$9,$10) as entry`,
    [companyA, item(invoice), invoice, run, actor, id(41), 'a'.repeat(64), 'provider-key', hash, body])
  return result.rows[0].entry
}

async function settlements() {
  const result = await db.query<{ credit_note_id: string; target_invoice_id: string; amount_inc_vat: string; dispatch_entry_id: string }>(
    `select credit_note_id, target_invoice_id, amount_inc_vat::text, dispatch_entry_id
       from gridex_invoice_groups.single_credit_settlements order by settled_at, credit_note_id`)
  return result.rows
}

async function v1Calls() {
  return (await db.query<{ invoice: string }>('select invoice from public.fixture_v1_calls')).rows.map(row => row.invoice)
}

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema gridex_invoice_groups;
    create function auth.role() returns text language sql stable as $$ select current_setting('fixture.role', true) $$;
    create table public.companies(id uuid primary key);
  `)
  for (const name of ['public.customer_invoices', 'public.invoice_export_items',
    'gridex_invoice_groups.single_credit_notes', 'gridex_invoice_groups.single_credit_note_lines']) {
    await db.exec(table(name))
  }
  await db.exec(`
    alter table public.customer_invoices add primary key (id), add unique (company_id, id);
    alter table gridex_invoice_groups.single_credit_notes add primary key (id), add unique (company_id, id);
    create table public.fixture_v1_calls(invoice uuid, wire text);
    create function public.gridex_reserve_direct_capway_invoice_v1(p_company uuid, p_item uuid, p_invoice uuid, p_run uuid,
      p_actor uuid, p_lease uuid, p_environment text, p_updated_at timestamptz, p_review_hash text, p_external_reference text,
      p_provider_key text, p_request_hash text, p_wire_body text) returns uuid language plpgsql as $$
    begin
      insert into public.fixture_v1_calls values (p_invoice, p_wire_body);
      return '${id(90)}'::uuid;
    end $$;
  `)
  await db.exec(forward)
  const invoices: Array<[string, string, string, string, string, string, string, string]> = [
    // invoice, company, customer, contract, provider, item status, environment, amount_inc_vat
    [sentOriginal, companyA, customerA, contractA, 'capway_aptic', 'sent', 'production', '625.00'],
    [nextInvoice, companyA, customerA, contractA, 'capway_aptic', 'pending', 'production', '500.00'],
    [laterInvoice, companyA, customerA, contractA, 'capway_aptic', 'pending', 'production', '500.00'],
    [otherContractOriginal, companyA, customerA, otherContract, 'capway_aptic', 'sent', 'production', '125.00'],
    [fileOriginal, companyA, customerA, contractA, 'nordfin_file', 'sent', 'production', '125.00'],
    [testOriginal, companyA, customerA, contractA, 'capway_aptic', 'sent', 'test', '125.00'],
    // Bolag B har samma kund- och avtals-ID: får aldrig blandas in.
    [foreignOriginal, companyB, customerA, contractA, 'capway_aptic', 'sent', 'production', '125.00'],
  ]
  await db.exec(`insert into public.companies(id) values ('${companyA}'),('${companyB}');`)
  for (const [invoice, company, customer, contract, provider, status, environment, amount] of invoices) {
    await db.query(`insert into public.invoice_export_items(id, company_id, export_run_id, provider, environment, status)
      values ($1,$2,$3,$4,$5,$6)`, [item(invoice), company, run, provider, environment, status])
    await db.query(`insert into public.customer_invoices(id, company_id, customer_id, customer_contract_id, invoice_export_item_id,
      invoice_number, invoice_reference, partner_invoice_reference, status, currency, amount_inc_vat, source_system)
      values ($1,$2,$3,$4,$5,$6,$6,'P-'||$6::text,$7,'SEK',$8,'canonical_invoice_export')`,
    [invoice, company, customer, contract, item(invoice), 'F-' + invoice.slice(-4), status === 'sent' ? 'sent' : 'draft', amount])
  }
  let sequence = 0
  const note = async (noteId: string, company: string, original: string, issuedAt: string,
    lines: Array<[number, number, number]>) => {
    const ex = lines.reduce((sum, [, net]) => sum + net, 0)
    const vat = lines.reduce((sum, [, , tax]) => sum + tax, 0)
    sequence += 1
    await db.query(`insert into gridex_invoice_groups.single_credit_notes(id, company_id, original_invoice_id, original_invoice_number,
      credit_number, mode, idempotency_key, request_sha256, reason, currency, amount_ex_vat, vat_amount, amount_inc_vat, issued_by, issued_at)
      values ($1,$2,$3,$4,$5,'lines',$6,$7,'Fel pris','SEK',$8,$9,$10,$11,$12)`,
    [noteId, company, original, 'F-' + original.slice(-4), 'KR-' + String(sequence).padStart(6, '0'), 'key-' + noteId,
      'b'.repeat(64), ex.toFixed(2), vat.toFixed(2), (ex + vat).toFixed(2), actor, issuedAt])
    for (const [rate, net, tax] of lines) {
      await db.query(`insert into gridex_invoice_groups.single_credit_note_lines(company_id, credit_note_id, original_invoice_id,
        original_line_id, vat_rate, amount_ex_vat, vat_amount, amount_inc_vat) values ($1,$2,$3,gen_random_uuid(),$4,$5,$6,$7)`,
      [company, noteId, original, rate, net.toFixed(2), tax.toFixed(2), (net + tax).toFixed(2)])
    }
  }
  // KR-000001: två rader med 25 % och en med 0 %, äldst.
  await note(id(60), companyA, sentOriginal, '2026-12-01T10:00:00Z', [[0.25, -40, -10], [0.25, -60, -15], [0, -20, 0]])
  // KR-000002: för stor för att rymmas på nästa faktura efter KR-000001 (500 - 145 = 355 kvar).
  await note(id(61), companyA, sentOriginal, '2026-12-02T10:00:00Z', [[0.25, -300, -75]])
  await note(id(62), companyA, otherContractOriginal, '2026-12-01T09:00:00Z', [[0.25, -20, -5]])
  await note(id(63), companyA, fileOriginal, '2026-12-01T09:00:00Z', [[0.25, -20, -5]])
  await note(id(64), companyA, testOriginal, '2026-12-01T09:00:00Z', [[0.25, -20, -5]])
  await note(id(65), companyB, foreignOriginal, '2026-12-01T09:00:00Z', [[0.25, -20, -5]])
  await as('service_role')
})

afterEach(async () => { await db.close() })

const firstNoteRows = [creditRow('KR-000001-1', -20, 0), creditRow('KR-000001-2', -100, -25)]

describe('FK-02 kreditnota dras av på nästa Capway-faktura', () => {
  it('listar bara kreditnotor för samma kund, avtal, bolag och miljö på Capway-skickade original, äldst först och per momssats', async () => {
    expect(await deductions()).toEqual([{
      creditNoteId: id(60), creditNumber: 'KR-000001', originalInvoiceId: sentOriginal,
      originalInvoiceNumber: 'F-' + sentOriginal.slice(-4),
      amountExVat: '-120.00', vatAmount: '-25.00', amountIncVat: '-145.00',
      rows: [
        { rowReference: 'KR-000001-1', vatRate: '0', amountExVat: '-20.00', vatAmount: '0.00' },
        { rowReference: 'KR-000001-2', vatRate: '0.25', amountExVat: '-100.00', vatAmount: '-25.00' },
      ],
    }])
  })

  it('tar bara hela kreditnotor så länge något återstår att betala; resten väntar', async () => {
    await db.exec(`update public.customer_invoices set amount_inc_vat=1000 where id='${nextInvoice}'`)
    expect((await deductions()).map(note => note.creditNumber)).toEqual(['KR-000001', 'KR-000002'])
    await db.exec(`update public.customer_invoices set amount_inc_vat=145 where id='${nextInvoice}'`)
    expect(await deductions()).toEqual([])
  })

  it('bolagsisolering: bolag B:s kreditnota med samma kund- och avtals-ID dras aldrig hos bolag A, och tvärtom', async () => {
    const listed = (await deductions()).map(note => note.creditNoteId)
    expect(listed).not.toContain(id(65))
    expect(await deductions(nextInvoice, companyB)).toEqual([])
  })

  it('reserverar, kontrollerar wire-kroppen och avräknar kreditnotan mot fakturan i samma transaktion', async () => {
    const entry = await reserve(wire([energy, ...firstNoteRows]))
    expect(entry).toBe(id(90))
    expect(await v1Calls()).toEqual([nextInvoice])
    expect(await settlements()).toEqual([
      { credit_note_id: id(60), target_invoice_id: nextInvoice, amount_inc_vat: '-145.00', dispatch_entry_id: id(90) },
    ])
    // Ett nytt försök för samma faktura får samma kreditnota och avräknar den inte två gånger.
    expect((await deductions()).map(note => note.creditNumber)).toEqual(['KR-000001'])
    await reserve(wire([energy, ...firstNoteRows]))
    expect(await settlements()).toHaveLength(1)
  })

  it('den riktiga payload-byggaren ger en wire-kropp som reservationen godtar och avräknar', async () => {
    const payload = buildCapwayInvoicePayload({
      config: { companyId: companyA, environment: 'production', provider: 'capway_aptic', baseUrl: 'http://127.0.0.1',
        authMode: 'apikey', defaultService: 'synthetic-service', defaultFinancingMode: 'invoice_service' },
      seller: syntheticCapwaySeller, customer: { id: customerA }, underlay: { price_area: 'SE3' },
      pricingRun: { id: 'run-next', total_inc_vat: 500 },
      invoiceDate: '2026-12-19T12:00:00.000Z', dueDate: '2027-01-28T12:00:00.000Z',
      pricingLines: [{ id: 'energy-1', description: 'Energi', amount_ex_vat: 400, vat_rate: 0.25, vat_amount: 100, amount_inc_vat: 500 }],
      delivery: { recipient: 'Kund', email: 'kund@example.invalid', reference: null, street: 'Kundgatan 1', postalCode: '11122',
        city: 'Stockholm', country: 'SE', channelCode: 'Email' },
      creditDeductions: parseCapwayCreditDeductions(await deductions()),
    })
    await reserve(JSON.stringify([payload]))
    expect((await settlements()).map(row => row.credit_note_id)).toEqual([id(60)])
  })

  it('en avräknad kreditnota dras aldrig på en annan faktura', async () => {
    await reserve(wire([energy, ...firstNoteRows]))
    // KR-000001 är avräknad mot nextInvoice; laterInvoice får bara den väntande KR-000002.
    expect((await deductions(laterInvoice)).map(note => note.creditNumber)).toEqual(['KR-000002'])
    await expect(reserve(wire([energy, ...firstNoteRows]), laterInvoice)).rejects.toThrow(/capway_credit_deduction_changed/)
    expect(await settlements()).toHaveLength(1)
  })

  it.each([
    ['saknad kreditrad', [energy, firstNoteRows[1]]],
    ['ändrat belopp', [energy, firstNoteRows[0], creditRow('KR-000001-2', -100, -24)]],
    ['påhittad kreditrad', [energy, ...firstNoteRows, creditRow('KR-000002-1', -300, -75)]],
    ['kreditrad inkl. moms', [energy, firstNoteRows[0], { ...firstNoteRows[1], includingVAT: true }]],
  ])('nekar en wire-kropp med %s och avräknar ingenting', async (_case, rows) => {
    await expect(reserve(wire(rows))).rejects.toThrow(/capway_credit_deduction_(changed|wire_invalid)/)
    expect(await settlements()).toEqual([])
    expect(await v1Calls()).toEqual([])
  })

  it('nekar när skuldens totalsummor inte räknar in avdraget', async () => {
    await expect(reserve(wire([energy, ...firstNoteRows], { principal: 400, vat: 100 })))
      .rejects.toThrow(/capway_credit_deduction_wire_invalid/)
    expect(await settlements()).toEqual([])
  })

  it('nekar andra roller och en wire-kropp som inte matchar hashen', async () => {
    await as('authenticated')
    await expect(deductions()).rejects.toThrow(/capway_credit_deduction_forbidden/)
    await expect(reserve(wire([energy, ...firstNoteRows]))).rejects.toThrow(/capway_direct_invoice_wire_unverified/)
    await as('service_role')
    const body = wire([energy, ...firstNoteRows])
    await expect(db.query(`select public.gridex_reserve_direct_capway_invoice_v2($1,$2,$3,$4,$5,$6,'production',now(),'x','run-next',
      'provider-key',$7,$8)`, [companyA, item(nextInvoice), nextInvoice, run, actor, id(41), 'c'.repeat(64), body]))
      .rejects.toThrow(/capway_direct_invoice_wire_unverified/)
    expect(await settlements()).toEqual([])
  })
})
