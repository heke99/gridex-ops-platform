// finding: BILLNEG01.04
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// BILLNEG01.04, ägarbeslut 2026-12-05: en enskild faktura krediteras helt eller
// delvis (rader eller belopp) som egen verifikation länkad till originalet.
// Fakturatabellernas riktiga kolumner och kontroller läses ur supabase/schema.sql.
// Behörighetsfunktionen och auth.role() är ändliga portar. Migrationen körs oförändrad.
// Partnerhändelsen körs med den riktiga triggerfunktionen och triggern; bara
// utsändaren (private.gridex_emit_partner_resource_event_v2) är en inspelande port.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const partnerEvents = readFileSync('supabase/migrations/20260816170000_partner_api_v1_canonical_surface_events.sql', 'utf8')
function partnerInvoiceTrigger() {
  const fn = partnerEvents.match(/create or replace function private\.gridex_partner_invoice_event_v2\(\)[\s\S]*?\n\$function\$;/)?.[0]
  const trigger = schema.match(/CREATE TRIGGER customer_invoices_partner_api_events_v2 [^\n]*;/)?.[0]
  if (!fn || !trigger) throw new Error('Missing partner invoice event trigger')
  return fn + '\n' + trigger
}
const forward = readFileSync('supabase/migrations/20261207900000_single_invoice_credit_notes.sql', 'utf8')

function table(qualified: string) {
  const escaped = qualified.replace('.', '\\.')
  const found = schema.match(new RegExp(`CREATE TABLE ${escaped} \\([\\s\\S]*?\\n\\);`))?.[0]
  if (!found) throw new Error('Missing captured table: ' + qualified)
  return found
}

const id = (value: number) => `30000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const companyA = id(1), companyB = id(2), actor = id(5), outsider = id(6)
const invoiceA = id(10), invoiceB = id(11), customerA = id(30), customerB = id(31)
const lineEnergy = id(20), lineFee = id(21), lineB = id(22)

let db: PGlite

async function issue(args: {
  company?: string; invoice?: string; user?: string; key: string; reason?: string; lines?: unknown
}) {
  const result = await db.query<{ receipt: Record<string, unknown> }>(
    'select public.gridex_issue_single_invoice_credit_v1($1,$2,$3,$4,$5,$6) as receipt',
    [args.company ?? companyA, args.invoice ?? invoiceA, args.user ?? actor, args.key, args.reason ?? 'Fel pris',
      args.lines === undefined ? null : JSON.stringify(args.lines)])
  return result.rows[0].receipt
}

async function credited(invoice = invoiceA) {
  const rows = await db.query<{ ex: string; vat: string; inc: string; notes: number }>(`select coalesce(sum(amount_ex_vat),0)::text ex,
      coalesce(sum(vat_amount),0)::text vat, coalesce(sum(amount_inc_vat),0)::text inc, count(*)::int notes
    from gridex_invoice_groups.single_credit_notes where original_invoice_id=$1`, [invoice])
  return rows.rows[0]
}

async function original(invoice = invoiceA) {
  const rows = await db.query<{ status: string; amount_ex_vat: string; vat_amount: string; amount_inc_vat: string; updated_by: string | null }>(
    `select status, amount_ex_vat::text, vat_amount::text, amount_inc_vat::text, updated_by
       from public.customer_invoices where id=$1`, [invoice])
  return rows.rows[0]
}

async function originalLines(invoice = invoiceA) {
  const rows = await db.query<{ id: string; amount_ex_vat: string; vat_amount: string; amount_inc_vat: string }>(
    `select id, amount_ex_vat::text, vat_amount::text, amount_inc_vat::text from public.customer_invoice_lines
      where invoice_id=$1 order by id`, [invoice])
  return rows.rows
}

async function partnerEventsFor(reference = 'ref-a') {
  const rows = await db.query<{ event_type: string; data: { status: string }; dedupe: string; company_id: string }>(
    'select event_type, data, dedupe, company_id from public.fixture_partner_events where reference=$1', [reference])
  return rows.rows
}

beforeEach(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema gridex_invoice_groups;
    create function auth.role() returns text language sql stable as $$ select current_setting('fixture.role',true) $$;
    create table public.companies(id uuid primary key, status text not null default 'active',
      is_active boolean not null default true, is_paused boolean not null default false);
    create table public.fixture_permissions(actor uuid, company uuid, permission text);
    create schema private;
    create table public.customers(id uuid primary key, company_id uuid not null, metadata jsonb not null default '{}');
    create table public.fixture_partner_events(company_id uuid, customer_id uuid, event_type text, resource text,
      reference text, data jsonb, dedupe text);
    create function private.gridex_emit_partner_resource_event_v2(p_company uuid, p_customer uuid, p_type text,
      p_resource text, p_reference text, p_data jsonb, p_dedupe text) returns void language sql as $$
        insert into public.fixture_partner_events values (p_company,p_customer,p_type,p_resource,p_reference,p_data,p_dedupe) $$;
    create function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text)
      returns boolean language sql stable as $$
        select exists(select from public.fixture_permissions f where (f.actor,f.company,f.permission)=(p_actor_user_id,p_company_id,p_permission)) $$;
  `)
  await db.exec(table('public.customer_invoices'))
  await db.exec('create unique index customer_invoices_company_id_id_uidx on public.customer_invoices (company_id, id)')
  await db.exec(table('public.customer_invoice_lines'))
  await db.exec('alter table public.customer_invoice_lines add primary key (id)')
  await db.exec(partnerInvoiceTrigger())
  await db.exec(forward)
  await db.exec(`
    insert into public.companies(id) values ('${companyA}'),('${companyB}');
    insert into public.customers(id,company_id,metadata) values ('${customerA}','${companyA}','{"source_channel":"partner_api"}'),
      ('${customerB}','${companyB}','{}');
    insert into public.fixture_permissions values ('${actor}','${companyA}','billing_adjustment.full_credit_decide'),
      ('${actor}','${companyB}','billing_adjustment.full_credit_decide');
    insert into public.customer_invoices(id,company_id,customer_id,source_system,status,currency,issued_at,invoice_number,invoice_reference,
      amount_ex_vat,vat_amount,amount_inc_vat,due_date,updated_at,partner_invoice_reference)
    values ('${invoiceA}','${companyA}','${customerA}','manual','overdue','SEK','2026-11-02T08:00:00Z','F-100','ref-a',300.00,75.00,375.00,
             '2026-11-30','2026-12-01T08:00:00Z','ref-a'),
           ('${invoiceB}','${companyB}','${customerB}','manual','issued','SEK','2026-11-02T08:00:00Z','F-200','ref-b',100.00,25.00,125.00,
             '2026-11-30','2026-12-01T08:00:00Z','ref-b');
    delete from public.fixture_partner_events;
    insert into public.customer_invoice_lines(id,company_id,invoice_id,description,amount_ex_vat,vat_amount,amount_inc_vat,vat_rate,sort_order)
    values ('${lineEnergy}','${companyA}','${invoiceA}','El',200.00,50.00,250.00,0.25,1),
           ('${lineFee}','${companyA}','${invoiceA}','Fast avgift',100.00,25.00,125.00,0.25,2),
           ('${lineB}','${companyB}','${invoiceB}','El',100.00,25.00,125.00,0.25,1);
  `)
  await db.exec(`set fixture.role = 'service_role'`)
})

afterEach(async () => { await db.close() })

describe('BILLNEG01.04 kredit av enskild faktura', () => {
  it('helkredit: egen verifikation länkad till originalet, spegelvända belopp och korrekt moms', async () => {
    const receipt = await issue({ key: 'full-credit-0001' })
    expect(receipt).toMatchObject({
      creditNumber: 'KR-000001', originalInvoiceId: invoiceA, originalInvoiceNumber: 'F-100', mode: 'full',
      amountExVat: '-300.00', vatAmount: '-75.00', amountIncVat: '-375.00', existing: false, issuedBy: actor,
    })
    expect(receipt.lines).toHaveLength(2)
    expect(await credited()).toMatchObject({ inc: '-375.00', notes: 1 })

    expect(receipt).toMatchObject({ originalStatus: 'credited', creditedAmountIncVat: '375.00', remainingAmountIncVat: '0.00' })

    // Helkredit: originalet blir 'credited' i samma transaktion; beloppen och raderna är orörda (BFL).
    const linesBefore = [
      { id: lineEnergy, amount_ex_vat: '200.00', vat_amount: '50.00', amount_inc_vat: '250.00' },
      { id: lineFee, amount_ex_vat: '100.00', vat_amount: '25.00', amount_inc_vat: '125.00' },
    ]
    expect(await original()).toEqual({ status: 'credited', amount_ex_vat: '300.00', vat_amount: '75.00', amount_inc_vat: '375.00',
      updated_by: actor })
    expect(await originalLines()).toEqual(linesBefore)

    // Partnerhändelse via den befintliga statustriggern, i rätt bolag.
    const partner = await partnerEventsFor()
    expect(partner).toHaveLength(1)
    expect(partner[0]).toMatchObject({ event_type: 'invoice.updated', data: { status: 'credited' }, company_id: companyA })
    // Ändringsspåret följer kreditnotan, så partnerhändelsens dedupliceringsnyckel är ny och inte originalets.
    const stamp = await db.query<{ same: boolean }>(`select i.updated_at = n.issued_at as same
      from public.customer_invoices i join gridex_invoice_groups.single_credit_notes n on n.original_invoice_id = i.id
      where i.id = $1`, [invoiceA])
    expect(stamp.rows).toEqual([{ same: true }])
    expect(partner[0].dedupe).not.toContain('2026-12-01')

    // Revisionsrad med statusbytet.
    const events = await db.query<{ action: string; actor_user_id: string; company_id: string; idempotency_key: string;
      details: Record<string, unknown> }>(
      'select action, actor_user_id, company_id, idempotency_key, details from gridex_invoice_groups.single_credit_events')
    expect(events.rows).toHaveLength(1)
    expect(events.rows[0]).toMatchObject({ action: 'single_invoice_credit_issued', actor_user_id: actor, company_id: companyA,
      idempotency_key: 'full-credit-0001',
      details: { originalStatusBefore: 'overdue', originalStatusAfter: 'credited', remainingAmountIncVat: '0.00' } })

    // Upprepning med samma nyckel ger samma verifikation utan nytt statusbyte eller ny händelse.
    expect(await issue({ key: 'full-credit-0001' })).toMatchObject({ creditNoteId: receipt.creditNoteId, existing: true,
      originalStatus: 'credited' })
    expect(await partnerEventsFor()).toHaveLength(1)

    // Verifikation och revisionsrad kan inte ändras eller tas bort.
    await expect(db.exec(`update gridex_invoice_groups.single_credit_notes set reason='x'`)).rejects.toThrow('single_invoice_credit_immutable')
    await expect(db.exec(`delete from gridex_invoice_groups.single_credit_note_lines`)).rejects.toThrow('single_invoice_credit_immutable')
    await expect(db.exec(`delete from gridex_invoice_groups.single_credit_events`)).rejects.toThrow('single_invoice_credit_immutable')

    // Inget återstår att kreditera: en krediterad faktura krediteras inte igen.
    await expect(issue({ key: 'full-credit-0002' })).rejects.toThrow('single_invoice_credit_original_not_creditable')
    await expect(issue({ key: 'full-credit-0003', lines: [{ line_id: lineFee, amount_ex_vat: '1' }] }))
      .rejects.toThrow('single_invoice_credit_original_not_creditable')
  })

  it('delkredit per rad: krediterar radens återstod och lämnar övriga rader krediterbara', async () => {
    const receipt = await issue({ key: 'line-credit-0001', lines: [{ line_id: lineFee }] })
    expect(receipt).toMatchObject({ mode: 'lines', amountExVat: '-100.00', vatAmount: '-25.00', amountIncVat: '-125.00' })
    expect(receipt.lines).toEqual([{ originalLineId: lineFee, vatRate: '0.25', amountExVat: '-100.00', vatAmount: '-25.00', amountIncVat: '-125.00' }])
    // Delkredit: originalets status är oförändrad och kvarvarande belopp är rätt.
    expect(receipt).toMatchObject({ originalStatus: 'overdue', creditedAmountIncVat: '125.00', remainingAmountIncVat: '250.00' })
    expect(await original()).toMatchObject({ status: 'overdue', amount_inc_vat: '375.00', updated_by: null })
    expect(await partnerEventsFor()).toHaveLength(0)
    await expect(issue({ key: 'line-credit-0002', lines: [{ line_id: lineFee }] })).rejects.toThrow('single_invoice_credit_exceeds_remaining')
    // Helkredit därefter tar bara det som återstår och gör originalet krediterat.
    const rest = await issue({ key: 'line-credit-0003' })
    expect(rest).toMatchObject({ creditNumber: 'KR-000002', amountIncVat: '-250.00', originalStatus: 'credited',
      creditedAmountIncVat: '375.00', remainingAmountIncVat: '0.00' })
    expect(await credited()).toMatchObject({ ex: '-300.00', vat: '-75.00', inc: '-375.00', notes: 2 })
    expect(await original()).toMatchObject({ status: 'credited', amount_inc_vat: '375.00' })
    expect((await partnerEventsFor()).map(e => e.data.status)).toEqual(['credited'])
  })

  it('delkredit belopp: momsen räknas på beloppet och sista delen tar exakt återstående moms', async () => {
    const first = await issue({ key: 'amount-credit-0001', lines: [{ line_id: lineEnergy, amount_ex_vat: '33.33' }] })
    expect(first).toMatchObject({ mode: 'amount', amountExVat: '-33.33', vatAmount: '-8.33', amountIncVat: '-41.66',
      originalStatus: 'overdue', creditedAmountIncVat: '41.66', remainingAmountIncVat: '333.34' })
    const second = await issue({ key: 'amount-credit-0002', lines: [{ line_id: lineEnergy, amount_ex_vat: '166.67' }] })
    expect(second).toMatchObject({ amountExVat: '-166.67', vatAmount: '-41.67', amountIncVat: '-208.34',
      originalStatus: 'overdue', creditedAmountIncVat: '250.00', remainingAmountIncVat: '125.00' })
    const line = await db.query<{ ex: string; vat: string }>(`select sum(amount_ex_vat)::text ex, sum(vat_amount)::text vat
      from gridex_invoice_groups.single_credit_note_lines where original_line_id=$1`, [lineEnergy])
    expect(line.rows[0]).toEqual({ ex: '-200.00', vat: '-50.00' })
    // Raden är helt krediterad men fakturan har en okrediterad rad kvar: status oförändrad.
    expect(await original()).toMatchObject({ status: 'overdue' })
    // Den tredje delkrediten som tillsammans med de tidigare blir hela beloppet gör originalet krediterat.
    const third = await issue({ key: 'amount-credit-0003', lines: [{ line_id: lineFee, amount_ex_vat: '100.00' }] })
    expect(third).toMatchObject({ amountIncVat: '-125.00', originalStatus: 'credited', creditedAmountIncVat: '375.00',
      remainingAmountIncVat: '0.00' })
    expect(await original()).toEqual({ status: 'credited', amount_ex_vat: '300.00', vat_amount: '75.00', amount_inc_vat: '375.00',
      updated_by: actor })
    expect((await partnerEventsFor()).map(e => e.data.status)).toEqual(['credited'])
  })

  it('överkredit nekas per rad och totalt, och felaktig indata nekas', async () => {
    await expect(issue({ key: 'over-credit-0001', lines: [{ line_id: lineEnergy, amount_ex_vat: '200.01' }] }))
      .rejects.toThrow('single_invoice_credit_exceeds_remaining')
    await issue({ key: 'over-credit-0002', lines: [{ line_id: lineEnergy, amount_ex_vat: '150' }] })
    await expect(issue({ key: 'over-credit-0003', lines: [{ line_id: lineEnergy, amount_ex_vat: '50.01' }] }))
      .rejects.toThrow('single_invoice_credit_exceeds_remaining')
    for (const lines of [[{ line_id: lineEnergy, amount_ex_vat: '-5' }], [{ line_id: lineEnergy, amount_ex_vat: '1.005' }],
      [{ line_id: lineEnergy }, { line_id: lineEnergy }], [{ line_id: lineB }], [{ line_id: lineEnergy, extra: 1 }]]) {
      await expect(issue({ key: 'bad-input-0001', lines })).rejects.toThrow('single_invoice_credit_input_invalid')
    }
    expect(await credited()).toMatchObject({ inc: '-187.50', notes: 1 })

    // Tabellvakten stoppar även en skrivare som går förbi utfärdaren.
    const note = await db.query<{ id: string }>('select id from gridex_invoice_groups.single_credit_notes')
    await expect(db.exec(`insert into gridex_invoice_groups.single_credit_note_lines(company_id,credit_note_id,original_invoice_id,
        original_line_id,vat_rate,amount_ex_vat,vat_amount,amount_inc_vat)
      values ('${companyA}','${note.rows[0].id}','${invoiceA}','${lineEnergy}',0.25,-60.00,-15.00,-75.00)`))
      .rejects.toThrow('single_invoice_credit_exceeds_remaining')
    await expect(db.exec(`insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,
        credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
      values ('${companyA}','${invoiceA}','F-100','KR-999999','amount','forged-total-01','${'b'.repeat(64)}','x','SEK',-400,-100,-500,'${actor}')`))
      .rejects.toThrow('single_invoice_credit_exceeds_remaining')
  })

  it('parallella krediter: samma faktura överskrids aldrig och samma idempotensnyckel ger en verifikation', async () => {
    const results = await Promise.allSettled([
      issue({ key: 'parallel-0001', lines: [{ line_id: lineEnergy, amount_ex_vat: '150' }] }),
      issue({ key: 'parallel-0002', lines: [{ line_id: lineEnergy, amount_ex_vat: '150' }] }),
    ])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find(r => r.status === 'rejected') as PromiseRejectedResult
    expect(String(rejected.reason)).toContain('single_invoice_credit_exceeds_remaining')

    const same = await Promise.all([
      issue({ key: 'parallel-0003', lines: [{ line_id: lineFee }] }),
      issue({ key: 'parallel-0003', lines: [{ line_id: lineFee }] }),
    ])
    expect(same[0].creditNoteId).toBe(same[1].creditNoteId)
    expect(same.map(r => r.existing).sort()).toEqual([false, true])
    await expect(issue({ key: 'parallel-0003', lines: [{ line_id: lineEnergy, amount_ex_vat: '1' }] }))
      .rejects.toThrow('single_invoice_credit_idempotency_conflict')
    expect(await credited()).toMatchObject({ notes: 2 })
    const events = await db.query<{ n: number }>('select count(*)::int n from gridex_invoice_groups.single_credit_events')
    expect(events.rows[0].n).toBe(2)
  })

  it('kreditnummer: serien trunkeras inte vid sexsiffrigt löpnummer, KR-999999 följs av KR-1000000', async () => {
    await db.exec(`insert into gridex_invoice_groups.single_credit_series values ('${companyA}', 999998)`)
    const first = await issue({ key: 'series-edge-0001', lines: [{ line_id: lineFee, amount_ex_vat: '10' }] })
    const second = await issue({ key: 'series-edge-0002', lines: [{ line_id: lineFee, amount_ex_vat: '10' }] })
    const third = await issue({ key: 'series-edge-0003', lines: [{ line_id: lineFee, amount_ex_vat: '10' }] })
    expect([first.creditNumber, second.creditNumber, third.creditNumber]).toEqual(['KR-999999', 'KR-1000000', 'KR-1000001'])
    const numbers = await db.query<{ n: number; d: number }>(
      'select count(*)::int n, count(distinct credit_number)::int d from gridex_invoice_groups.single_credit_notes')
    expect(numbers.rows[0]).toEqual({ n: 3, d: 3 })
  })

  it('annat bolag nekas: originalet syns inte i fel bolag och behörighet krävs i bolaget', async () => {
    await expect(issue({ company: companyB, invoice: invoiceA, key: 'tenant-0001' })).rejects.toThrow('single_invoice_credit_original_missing')
    await expect(issue({ company: companyA, invoice: invoiceA, user: outsider, key: 'tenant-0002' })).rejects.toThrow('single_invoice_credit_forbidden')
    await db.exec(`set fixture.role = 'authenticated'`)
    await expect(issue({ key: 'tenant-0003' })).rejects.toThrow('single_invoice_credit_forbidden')
    await db.exec(`set fixture.role = 'service_role'`)
    // En rad från bolag B kan inte smugglas in i en kredit i bolag A.
    await expect(db.exec(`insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,original_invoice_number,
        credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,amount_inc_vat,issued_by)
      values ('${companyA}','${invoiceB}','F-200','KR-999998','full','forged-tenant-1','${'c'.repeat(64)}','x','SEK',-100,-25,-125,'${actor}')`))
      .rejects.toThrow(/foreign key|violates/)
    expect(await credited(invoiceA)).toMatchObject({ notes: 0 })
    // Bolag B:s egen serie är oberoende.
    expect(await issue({ company: companyB, invoice: invoiceB, key: 'tenant-0004' })).toMatchObject({ creditNumber: 'KR-000001',
      originalStatus: 'credited' })
    // Statusbytet träffar bara bolag B:s faktura; bolag A:s faktura och händelser är orörda.
    expect(await original(invoiceB)).toMatchObject({ status: 'credited' })
    expect(await original(invoiceA)).toMatchObject({ status: 'overdue', updated_by: null })
    expect(await partnerEventsFor('ref-a')).toHaveLength(0)
    expect(await partnerEventsFor('ref-b')).toHaveLength(0)
  })

  it('samlingsfakturor och ej utfärdade fakturor krediteras inte här', async () => {
    await db.exec(`update public.customer_invoices set source_system='invoice_group_v1' where id='${invoiceA}'`)
    await expect(issue({ key: 'group-0001' })).rejects.toThrow('single_invoice_credit_original_not_creditable')
    // Testprisseriens fakturor ändras bara via seriens eget flöde och kan därför inte krediteras här.
    await db.exec(`update public.customer_invoices set source_system='invoice_price_series_test_v1' where id='${invoiceA}'`)
    await expect(issue({ key: 'series-0001' })).rejects.toThrow('single_invoice_credit_original_not_creditable')
    await db.exec(`update public.customer_invoices set source_system='manual', status='draft' where id='${invoiceA}'`)
    await expect(issue({ key: 'draft-0001' })).rejects.toThrow('single_invoice_credit_original_not_creditable')
    expect(await credited()).toMatchObject({ notes: 0 })
  })
})

// Granskningsfynd 2 på #1304: taket och statusbytet ska bygga på samma storhet,
// fakturans kvarvarande belopp inkl. moms. Kvar 0,00 betyder alltid 'credited', och
// en helkredit av en okrediterad giltig faktura nekas aldrig (blandade tecken,
// öresavvikelse mellan rad och ex+moms, radbelopp med fler än två decimaler).
describe('BILLNEG01.04 tak och statusbyte är samma villkor', () => {
  type Line = [ex: string, vat: string, inc: string, rate?: string]
  let serial = 100

  async function invoiceWith(total: [ex: string, vat: string, inc: string], lines: Line[]) {
    const invoice = id(serial++)
    await db.query(`insert into public.customer_invoices(id,company_id,customer_id,source_system,status,currency,issued_at,
        invoice_number,invoice_reference,amount_ex_vat,vat_amount,amount_inc_vat,due_date,updated_at,partner_invoice_reference)
      values ($1,$2,$3,'manual','overdue','SEK','2026-11-02T08:00:00Z',$4,$5,$6,$7,$8,'2026-11-30','2026-12-01T08:00:00Z',$5)`,
    [invoice, companyA, customerA, 'F-' + serial, 'ref-' + invoice, ...total])
    const ids: string[] = []
    for (const [index, [ex, vat, inc, rate]] of lines.entries()) {
      const line = id(serial++)
      ids.push(line)
      await db.query(`insert into public.customer_invoice_lines(id,company_id,invoice_id,description,amount_ex_vat,vat_amount,
          amount_inc_vat,vat_rate,sort_order) values ($1,$2,$3,'Rad',$4,$5,$6,$7,$8)`,
      [line, companyA, invoice, ex, vat, inc, rate ?? '0.25', index + 1])
    }
    return { invoice, lines: ids }
  }

  async function creditOf(invoice: string, key: string, lines?: unknown) {
    return issue({ invoice, key, lines })
  }

  it('(a) rader med olika tecken: delkredit som når fakturans belopp gör den krediterad, och helkredit tar exakt återstoden', async () => {
    const mixed = await invoiceWith(['100.00', '25.00', '125.00'], [['200.00', '50.00', '250.00'], ['-100.00', '-25.00', '-125.00']])
    const partial = await creditOf(mixed.invoice, 'mixed-amount-01', [{ line_id: mixed.lines[0], amount_ex_vat: '100' }])
    expect(partial).toMatchObject({ amountIncVat: '-125.00', creditedAmountIncVat: '125.00', remainingAmountIncVat: '0.00',
      originalStatus: 'credited' })
    expect(await original(mixed.invoice)).toMatchObject({ status: 'credited', amount_inc_vat: '125.00' })
    await expect(creditOf(mixed.invoice, 'mixed-amount-02')).rejects.toThrow('single_invoice_credit_original_not_creditable')

    const full = await invoiceWith(['100.00', '25.00', '125.00'], [['200.00', '50.00', '250.00'], ['-100.00', '-25.00', '-125.00']])
    const receipt = await creditOf(full.invoice, 'mixed-full-0001')
    expect(receipt).toMatchObject({ mode: 'full', amountExVat: '-100.00', vatAmount: '-25.00', amountIncVat: '-125.00',
      originalStatus: 'credited', remainingAmountIncVat: '0.00' })
    expect(receipt.lines).toEqual(expect.arrayContaining([
      expect.objectContaining({ originalLineId: full.lines[0], amountIncVat: '-250.00' }),
      expect.objectContaining({ originalLineId: full.lines[1], amountExVat: '100.00', vatAmount: '25.00', amountIncVat: '125.00' }),
    ]))

    // Delkredit följd av helkredit på blandade rader: helkrediten tar exakt fakturans återstod.
    const split = await invoiceWith(['100.00', '25.00', '125.00'], [['200.00', '50.00', '250.00'], ['-100.00', '-25.00', '-125.00']])
    expect(await creditOf(split.invoice, 'mixed-split-001', [{ line_id: split.lines[0], amount_ex_vat: '40' }]))
      .toMatchObject({ amountIncVat: '-50.00', remainingAmountIncVat: '75.00', originalStatus: 'overdue' })
    expect(await creditOf(split.invoice, 'mixed-split-002'))
      .toMatchObject({ amountIncVat: '-75.00', remainingAmountIncVat: '0.00', originalStatus: 'credited' })
  })

  it('(b) öresavvikelse mellan radens belopp inkl. moms och ex+moms: helkredit ger exakt fakturans belopp', async () => {
    const rounded = await invoiceWith(['300.00', '74.99', '374.99'], [['200.00', '50.00', '249.99'], ['100.00', '25.00', '125.00']])
    const receipt = await creditOf(rounded.invoice, 'ore-full-00001')
    expect(receipt).toMatchObject({ amountIncVat: '-374.99', creditedAmountIncVat: '374.99', remainingAmountIncVat: '0.00',
      originalStatus: 'credited' })
    expect(await original(rounded.invoice)).toMatchObject({ status: 'credited', amount_inc_vat: '374.99' })

    // Delkrediter per rad som tillsammans täcker fakturan ger också 'credited', aldrig kvar 0,00 med öppen status.
    const parts = await invoiceWith(['300.00', '74.99', '374.99'], [['200.00', '50.00', '249.99'], ['100.00', '25.00', '125.00']])
    expect(await creditOf(parts.invoice, 'ore-part-00001', [{ line_id: parts.lines[1] }]))
      .toMatchObject({ amountIncVat: '-125.00', remainingAmountIncVat: '249.99', originalStatus: 'overdue' })
    expect(await creditOf(parts.invoice, 'ore-part-00002', [{ line_id: parts.lines[0], amount_ex_vat: '200' }]))
      .toMatchObject({ amountIncVat: '-249.99', remainingAmountIncVat: '0.00', originalStatus: 'credited' })
  })

  it('(c) radbelopp med tre decimaler: helkredit nekas inte och summerar till fakturans belopp', async () => {
    const precise = await invoiceWith(['299.996', '75.004', '375.00'], [['199.996', '50.004', '250.000'], ['100.00', '25.00', '125.00']])
    expect(await creditOf(precise.invoice, 'dec3-full-0001')).toMatchObject({ amountIncVat: '-375.00', remainingAmountIncVat: '0.00',
      originalStatus: 'credited' })

    const fixture = await invoiceWith(['1447.61', '361.90', '1809.51'], [['1447.608', '361.902', '1809.510']])
    expect(await creditOf(fixture.invoice, 'dec3-full-0002')).toMatchObject({ amountIncVat: '-1809.51', originalStatus: 'credited' })

    // Avrundning per rad ger 250,02 mot fakturans 250,01: öret justeras så att summan blir exakt.
    const drift = await invoiceWith(['200.01', '50.00', '250.01'], [['100.005', '25.001', '125.006'], ['100.005', '25.001', '125.006']])
    const receipt = await creditOf(drift.invoice, 'dec3-full-0003')
    expect(receipt).toMatchObject({ amountIncVat: '-250.01', remainingAmountIncVat: '0.00', originalStatus: 'credited' })
    const lineTotals = (receipt.lines as { amountIncVat: string }[]).map(line => line.amountIncVat).sort()
    expect(lineTotals).toEqual(['-125.00', '-125.01'])
  })

  it('genererade fakturor och delkrediter: kvar 0,00 är alltid krediterad, och helkredit av återstoden lyckas alltid', async () => {
    let seed = 1304
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n }
    const money = (scale: number) => (next(40000) / scale).toFixed(scale === 100 ? 2 : 3)
    for (let round = 0; round < 12; round++) {
      // 1–3 rader, ibland tre decimaler, ibland en negativ rabattrad, ibland öresavvikelse i radens inkl. moms.
      const lines: Line[] = []
      const count = 1 + next(3)
      for (let n = 0; n < count; n++) {
        const scale = next(2) ? 100 : 1000
        const ex = Number(money(scale)) + 1
        const vat = Number((ex * 0.25).toFixed(scale === 100 ? 2 : 3))
        const drift = next(3) === 0 ? 0.01 : 0
        lines.push([ex.toFixed(3), vat.toFixed(3), (ex + vat - drift).toFixed(3)])
      }
      if (count > 1 && next(2)) {
        const [ex, vat] = lines[0].map(Number)
        lines.push([(-ex / 4).toFixed(2), (-vat / 4).toFixed(2), (-(ex + vat) / 4).toFixed(2)])
      }
      const rawInc = lines.reduce((sum, [, , inc]) => sum + Number(inc), 0)
      const total = rawInc.toFixed(2)
      const made = await invoiceWith(['0', '0', total], lines)
      for (let step = 0; step < 3; step++) {
        const line = made.lines[next(made.lines.length)]
        const receipt = await creditOf(made.invoice, `prop-${round}-${step}-part`, [{ line_id: line, amount_ex_vat: (1 + next(9000) / 100).toFixed(2) }])
          .catch((error: Error) => { expect(error.message).toMatch(/single_invoice_credit_(exceeds_remaining|original_not_creditable)/); return null })
        const state = await original(made.invoice)
        const sums = await credited(made.invoice)
        const remaining = (Number(total) + Number(sums.inc)).toFixed(2)
        expect(Number(remaining)).toBeGreaterThanOrEqual(0)
        expect(state.status === 'credited', `${remaining} ${JSON.stringify(lines)}`).toBe(remaining === '0.00')
        if (receipt) expect(receipt.remainingAmountIncVat).toBe(remaining)
      }
      if ((await original(made.invoice)).status !== 'credited') {
        const rest = await creditOf(made.invoice, `prop-${round}-full`)
        expect(rest, JSON.stringify(lines)).toMatchObject({ remainingAmountIncVat: '0.00', originalStatus: 'credited' })
        expect((await credited(made.invoice)).inc).toBe((-Number(total)).toFixed(2))
      }
    }
  })

  it('öresfördelningen beror inte på radernas sortering: ändrad sort_order mellan del- och helkredit ger kvar 0,00', async () => {
    const twin = await invoiceWith(['200.01', '50.00', '250.01'], [['100.005', '25.001', '125.006'], ['100.005', '25.001', '125.006']])
    expect(await creditOf(twin.invoice, 'sort-part-00001', [{ line_id: twin.lines[0] }]))
      .toMatchObject({ amountIncVat: '-125.00', remainingAmountIncVat: '125.01', originalStatus: 'overdue' })
    // Sorteringen kan ändras på en utfärdad faktura; underlaget får inte flytta öret.
    await db.query(`update public.customer_invoice_lines set sort_order = 3 - sort_order where invoice_id = $1`, [twin.invoice])
    expect(await creditOf(twin.invoice, 'sort-full-00001'))
      .toMatchObject({ amountIncVat: '-125.01', remainingAmountIncVat: '0.00', originalStatus: 'credited' })
    expect(await original(twin.invoice)).toMatchObject({ status: 'credited' })
  })

  it('radvakten nekar en direkt kreditrad som överskrider radens återstod även när fakturans tak räcker', async () => {
    // Fast avgift har 100,00 + 25,00 kvar. Beloppet exkl. moms respektive momsen överskrids var för sig;
    // båda krediterna ryms i fakturans 375,00 men inte i raden.
    for (const [ex, vat, key] of [['-120.00', '-25.00', 'direct-line-ex01'], ['-100.00', '-30.00', 'direct-line-vat1']]) {
      const inc = (Number(ex) + Number(vat)).toFixed(2)
      await expect(db.transaction(async tx => {
        const note = await tx.query<{ id: string }>(`insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,
            original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,
            amount_inc_vat,issued_by)
          values ($1,$2,'F-100','KR-900001','amount',$5,$3,'x','SEK',$6,$7,$8,$4) returning id`,
        [companyA, invoiceA, 'd'.repeat(64), actor, key, ex, vat, inc])
        await tx.query(`insert into gridex_invoice_groups.single_credit_note_lines(company_id,credit_note_id,original_invoice_id,
            original_line_id,vat_rate,amount_ex_vat,vat_amount,amount_inc_vat) values ($1,$2,$3,$4,0.25,$5,$6,$7)`,
        [companyA, note.rows[0].id, invoiceA, lineFee, ex, vat, inc])
      })).rejects.toThrow('single_invoice_credit_exceeds_remaining')
    }
    expect(await credited()).toMatchObject({ notes: 0 })
    expect(await original()).toMatchObject({ status: 'overdue' })
  })

  it('totaltaket nekar vid commit en direkt kredit inom radens återstod men över fakturans belopp', async () => {
    // Blandade tecken: hela den positiva raden (250,00) ryms i radtaket men överstiger fakturans 125,00.
    const mixed = await invoiceWith(['100.00', '25.00', '125.00'], [['200.00', '50.00', '250.00'], ['-100.00', '-25.00', '-125.00']])
    await expect(db.transaction(async tx => {
      const note = await tx.query<{ id: string }>(`insert into gridex_invoice_groups.single_credit_notes(company_id,original_invoice_id,
          original_invoice_number,credit_number,mode,idempotency_key,request_sha256,reason,currency,amount_ex_vat,vat_amount,
          amount_inc_vat,issued_by)
        values ($1,$2,'F-X','KR-900002','lines','direct-total-001',$3,'x','SEK',-200.00,-50.00,-250.00,$4) returning id`,
      [companyA, mixed.invoice, 'e'.repeat(64), actor])
      await tx.query(`insert into gridex_invoice_groups.single_credit_note_lines(company_id,credit_note_id,original_invoice_id,
          original_line_id,vat_rate,amount_ex_vat,vat_amount,amount_inc_vat) values ($1,$2,$3,$4,0.25,-200.00,-50.00,-250.00)`,
      [companyA, note.rows[0].id, mixed.invoice, mixed.lines[0]])
    })).rejects.toThrow('single_invoice_credit_exceeds_remaining')
    expect(await credited(mixed.invoice)).toMatchObject({ notes: 0 })
    // Samma tak via utfärdaren.
    await expect(creditOf(mixed.invoice, 'mixed-over-0001', [{ line_id: mixed.lines[0] }]))
      .rejects.toThrow('single_invoice_credit_exceeds_remaining')
  })

  it('en faktura vars belopp inte kan återges i ören nekas tydligt redan i krediterbarhetskontrollen', async () => {
    const odd = await invoiceWith(['100.00', '25.004', '125.004'], [['100.00', '25.004', '125.004']])
    await expect(creditOf(odd.invoice, 'odd-total-00001')).rejects.toThrow('single_invoice_credit_original_not_creditable')
    expect(await credited(odd.invoice)).toMatchObject({ notes: 0 })
  })
})
