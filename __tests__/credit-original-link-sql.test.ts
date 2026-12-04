import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest'

// Ägarbeslut: en kreditfaktura länkas internt till originalfakturan i samma bolag.
// Krediten låser originalets id och utfärdade fakturanummer i sitt frysta underlag
// och spegelvänder originalets låsta belopp. Nordfins XML-element är inte en del av
// detta (OPS-1811C-12, MAIN06.01/.02 förblir öppna).
//
// Riktig DDL för grupptabellerna och de riktiga kreditfunktionerna (spegling,
// projektion, intentionshash och den befintliga utfärdaren
// gridex_issue_group_full_credit_test_v1) läses ur supabase/schema.sql. Endast
// behörighet, granskningshash, verifierad dokumentkälla, nummerserie och revisionslogg
// är ändliga portar. Nummerstängslet mot ersättningsfakturor installeras inte här.
const schema = readFileSync('supabase/schema.sql', 'utf8')
const forward = readFileSync('supabase/migrations/20261203030000_credit_invoice_original_link.sql', 'utf8')

const groupTables = [
  'drafts', 'approvals', 'issue_outcomes', 'customer_documents',
  'full_credit_review_intents', 'full_credit_finance_decisions', 'full_credit_test_issues',
] as const

function table(name: string) {
  const found = schema.match(new RegExp(`CREATE TABLE gridex_invoice_groups\\.${name} \\([\\s\\S]*?\\n\\);`))?.[0]
  if (!found) throw new Error('Missing captured table: ' + name)
  return found
}

function constraints() {
  const names = groupTables.join('|')
  const pattern = new RegExp(`ALTER TABLE ONLY gridex_invoice_groups\\.(?:${names})\\n    ADD CONSTRAINT [^\\n]*;`, 'g')
  // drafts.invoice_id -> customer_invoices(id) is ported too; the port table has the column.
  return [...schema.matchAll(pattern)].map(match => match[0]).join('\n')
}

function fn(signature: string) {
  const start = schema.indexOf(`CREATE FUNCTION ${signature}(`)
  if (start < 0) throw new Error('Missing captured function: ' + signature)
  const tag = /AS (\$[A-Za-z_]*\$)/.exec(schema.slice(start))
  if (!tag) throw new Error('Missing body for ' + signature)
  const bodyStart = start + tag.index + tag[0].length
  const end = schema.indexOf(`${tag[1]};`, bodyStart)
  return schema.slice(start, end + tag[1].length + 1)
}

function trigger(name: string) {
  const found = schema.match(new RegExp(`CREATE TRIGGER ${name} [^\\n]*;`))?.[0]
  if (!found) throw new Error('Missing captured trigger: ' + name)
  return found
}

const id = (value: number) => `20000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`
const companyA = id(1), companyB = id(2), customerA = id(3), customerB = id(4), actor = id(5)
const invoiceA = id(10), invoiceB = id(11)
const hash = 'a'.repeat(64)

function originalDocument(invoiceNumber: string) {
  const site = (facility: string, reference: string) => ({
    facilityReference: facility, sourceReference: 'invoice_source_' + reference.repeat(32),
    periodStart: '2026-01-01', periodEnd: '2026-02-01', priceArea: 'SE3',
    quantityKwh: '5.00', amountExVat: '100.02', vatAmount: '25.01', amountIncVat: '125.03',
    pricing: [
      { description: 'El', quantity: '5.00', unit: 'kWh', unitPriceExVat: '20.004', vatRate: '0.25', exVat: '100.04', vat: '25.01', total: '125.05' },
      { description: 'Rabatt', quantity: null, unit: null, unitPriceExVat: null, vatRate: '0.25', exVat: '-0.02', vat: '0.00', total: '-0.02' },
    ],
  })
  return {
    format: 'gridex_customer_group_invoice_v1', invoiceNumber, invoiceReference: 'ref-' + invoiceNumber,
    issuedDate: '2026-02-02', dueDate: '2026-03-04', currency: 'SEK', quantityKwh: '10.00',
    amountExVat: '200.04', vatAmount: '50.02', amountIncVat: '250.06',
    sites: [site('facility-1', 'A'), site('facility-2', 'B')],
  }
}

let db: PGlite

async function seedOriginal(company: string, customer: string, invoice: string, number: string) {
  const body = JSON.stringify(originalDocument(number))
  await db.query(`insert into public.customer_invoices(id,company_id,customer_id,source_system,status,currency,issued_at,
      invoice_number,invoice_reference,calculation_snapshot,calculation_snapshot_sha256,amount_ex_vat,vat_amount,amount_inc_vat)
    values($1,$2,$3,'invoice_group_v1','issued','SEK','2026-02-02T08:00:00Z',$4,'ref-'||$4,'{}'::jsonb,
      encode(sha256(convert_to('{}'::jsonb::text,'UTF8')),'hex'),200.04,50.02,250.06)`, [invoice, company, customer, number])
  await db.query(`insert into gridex_invoice_groups.drafts(company_id,customer_id,billing_month,provider,environment,invoice_id,intent)
    values($1,$2,'2026-01','file_export','test',$3,'{}')`, [company, customer, invoice])
  await db.query(`insert into gridex_invoice_groups.approvals(company_id,invoice_id,review_hash,approved_by) values($1,$2,$3,$4)`,
    [company, invoice, hash, actor])
  await db.query(`insert into gridex_invoice_groups.issue_outcomes(company_id,invoice_id,review_hash,outcome,number,series_key,
      actor_user_id,effective_at,due_date,result) values($1,$2,$3,'issued',$4,'internal-test',$5,'2026-02-02T08:00:00Z','2026-03-04','{}')`,
  [company, invoice, hash, number, actor])
  await db.query(`insert into gridex_invoice_groups.customer_documents(company_id,invoice_id,customer_id,body,body_sha256)
    values($1,$2,$3,convert_to($4,'UTF8'),encode(sha256(convert_to($4,'UTF8')),'hex'))`, [company, invoice, customer, body])
  await db.query(`insert into public.companies(id) values($1) on conflict do nothing`, [company])
  await db.query(`insert into public.company_number_sequences(company_id,sequence_key,metadata)
    values($1::uuid,'internal-test',jsonb_build_object('invoice_issuer',jsonb_build_object('company_id',$2::text,'environment','test')))
    on conflict do nothing`, [company, company])
}

async function approvedIntent(company: string, invoice: string) {
  const intent = await db.query<{ id: string; sha: string }>(`insert into gridex_invoice_groups.full_credit_review_intents(
      company_id,original_invoice_id,original_review_hash,original_document_sha256,original_calculation_sha256,environment,reason,requested_by)
    select $1,$2,$3,d.body_sha256,i.calculation_snapshot_sha256,'test','Fel pris',$4
      from gridex_invoice_groups.customer_documents d join public.customer_invoices i on (i.company_id,i.id)=(d.company_id,d.invoice_id)
      where (d.company_id,d.invoice_id)=($1,$2)
    returning id, gridex_invoice_groups.full_credit_intent_sha256_v1(full_credit_review_intents) as sha`, [company, invoice, hash, actor])
  const { id: intentId, sha } = intent.rows[0]
  const decision = await db.query<{ id: string }>(`insert into gridex_invoice_groups.full_credit_finance_decisions(
      intent_id,company_id,original_invoice_id,intent_sha256,original_review_hash,original_document_sha256,original_calculation_sha256,
      environment,outcome,decided_by)
    select r.id,r.company_id,r.original_invoice_id,$2,r.original_review_hash,r.original_document_sha256,r.original_calculation_sha256,
      'test','approved',$3 from gridex_invoice_groups.full_credit_review_intents r where r.id=$1 returning id`, [intentId, sha, actor])
  return { intentId, intentSha: sha, decisionId: decision.rows[0].id }
}

async function issue(company: string, invoice: string) {
  const { intentId, intentSha, decisionId } = await approvedIntent(company, invoice)
  const result = await db.query<{ receipt: Record<string, unknown> }>(
    'select public.gridex_issue_group_full_credit_test_v1($1,$2,$3,$4,$5) as receipt', [company, intentId, decisionId, intentSha, actor])
  return result.rows[0].receipt
}

type ForgeOptions = { intentInvoice?: string; rowCreditNumber?: string }

/** Inserts a locked credit row directly, as a second writer would, to prove the table's own guard. */
async function forge(company: string, original: string, mutate: (body: Record<string, unknown>) => void, options: ForgeOptions = {}) {
  const { intentId, intentSha, decisionId } = await approvedIntent(company, options.intentInvoice ?? original)
  const creditId = id(99)
  const body: Record<string, unknown> = {
    format: 'gridex_internal_test_full_credit_v1', environment: 'test', creditId, creditNumber: 'KR-FORGED',
    issuedDate: '2026-02-10', original: { invoiceId: original, invoiceNumber: 'IN-A-1' },
    financeDecisionId: decisionId, intentSha256: intentSha,
    amountExVat: '-200.04', vatAmount: '-50.02', amountIncVat: '-250.06', currency: 'SEK',
  }
  mutate(body)
  const text = JSON.stringify(body)
  await db.query(`insert into gridex_invoice_groups.full_credit_test_issues(company_id,original_invoice_id,intent_id,finance_decision_id,
      intent_sha256,id,series_key,credit_number,issued_by,body,body_sha256)
    values($1,$2,$3,$4,$5,$6,'internal-test',$7,$8,convert_to($9,'UTF8'),encode(sha256(convert_to($9,'UTF8')),'hex'))`,
  [company, original, intentId, decisionId, intentSha, creditId, options.rowCreditNumber ?? 'KR-FORGED', actor, text])
}

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema gridex_invoice_groups;
    create function auth.role() returns text language sql stable as $$ select current_setting('fixture.role',true) $$;
    create table public.companies(id uuid primary key, billing_provider_environment text not null default 'test',
      invoice_export_target_system text not null default 'file_export', status text not null default 'active',
      is_active boolean not null default true, is_paused boolean not null default false);
    create table public.customer_invoices(id uuid primary key, company_id uuid not null, customer_id uuid, source_system text,
      status text, currency text, issued_at timestamptz, invoice_number text, invoice_reference text,
      calculation_snapshot jsonb not null default '{}', calculation_snapshot_sha256 text,
      amount_ex_vat numeric, vat_amount numeric, amount_inc_vat numeric, unique(company_id,id));
    create table public.company_number_sequences(company_id uuid, sequence_key text, metadata jsonb, primary key(company_id,sequence_key));
    create table public.audit_logs(company_id uuid, actor_user_id uuid, entity_type text, entity_id text, action text, metadata jsonb);
    create sequence public.fixture_credit_number;
    create function public.gridex_actor_has_company_permission(p_actor_user_id uuid, p_company_id uuid, p_permission text)
      returns boolean language sql stable as $$ select true $$;
    create function public.gridex_next_document_number(p_company_id uuid, p_sequence_key text, p_customer_number text default null)
      returns text language sql as $$ select 'KR-' || nextval('public.fixture_credit_number') $$;
  `)
  for (const name of groupTables) await db.exec(table(name))
  await db.exec(constraints())
  await db.exec(`
    create function gridex_invoice_groups.review_hash(p_company uuid, p_invoice uuid, p_month text, p_provider text,
      p_environment text, p_snapshot jsonb, p_intent jsonb) returns text language sql immutable as $$ select repeat('a',64) $$;
    create function gridex_invoice_groups.qualified_internal_series(p_company_id uuid, p_environment text)
      returns text language sql stable as $$ select 'internal-test' $$;
    create function gridex_invoice_groups.verified_neutral_file_source(p_company uuid, p_invoice uuid, p_issue_hash text)
      returns gridex_invoice_groups.customer_documents language sql stable as $$
        select d from gridex_invoice_groups.customer_documents d where (d.company_id,d.invoice_id)=(p_company,p_invoice) $$;
  `)
  for (const signature of [
    'gridex_invoice_groups.deny_full_credit_intent_mutation_v1',
    'gridex_invoice_groups.deny_full_credit_decision_mutation_v1',
    'gridex_invoice_groups.deny_full_credit_test_issue_mutation_v1',
    'gridex_invoice_groups.full_credit_intent_sha256_v1',
    'gridex_invoice_groups.mirror_frozen_credit_amounts_v1',
    'gridex_invoice_groups.project_frozen_full_credit_v1',
    'public.gridex_issue_group_full_credit_test_v1',
  ]) await db.exec(fn(signature))
  for (const name of [
    'full_credit_intent_no_update_delete', 'full_credit_decision_no_update_delete',
    'full_credit_test_issue_no_update_delete', 'full_credit_test_issue_no_truncate',
  ]) await db.exec(trigger(name))
  await db.exec(forward)
})

afterAll(async () => { await db.close() })

beforeEach(async () => {
  await db.exec(`begin; set local fixture.role = 'service_role'`)
  await seedOriginal(companyA, customerA, invoiceA, 'IN-A-1')
  await seedOriginal(companyB, customerB, invoiceB, 'IN-B-7')
})

afterEach(async () => { await db.exec('rollback') })

async function creditBody(company: string, invoice: string) {
  const row = await db.query<{ body: Record<string, unknown>; credit_number: string }>(`select convert_from(body,'UTF8')::jsonb as body, credit_number
    from gridex_invoice_groups.full_credit_test_issues where (company_id,original_invoice_id)=($1,$2)`, [company, invoice])
  return row.rows[0]
}

describe('kreditfakturans interna länk till originalfakturan', () => {
  it('låser originalets id och utfärdade nummer i krediten och spegelvänder de låsta beloppen', async () => {
    const receipt = await issue(companyA, invoiceA)
    expect(receipt).toMatchObject({ originalInvoiceId: invoiceA, status: 'internal_test_credit_issued', existing: false })
    const { body, credit_number } = await creditBody(companyA, invoiceA)
    expect(body.creditNumber).toBe(credit_number)
    expect(body.original).toMatchObject({ invoiceId: invoiceA, invoiceNumber: 'IN-A-1', issuedDate: '2026-02-02' })
    expect(body).toMatchObject({ amountExVat: '-200.04', vatAmount: '-50.02', amountIncVat: '-250.06', currency: 'SEK' })

    // Locked: the credit and its link can be neither changed nor removed.
    await expect(db.exec(`savepoint s; update gridex_invoice_groups.full_credit_test_issues set credit_number='X'`))
      .rejects.toThrow('invoice_group_full_credit_test_issue_immutable')
    await db.exec('rollback to savepoint s')
  })

  it('godkänner en kontrollerad länk inom samma bolag och returnerar originalet', async () => {
    const linked = await db.query<{ id: string; invoice_number: string; company_id: string }>(
      'select (gridex_invoice_groups.credit_original_link_v1($1,$2,$3)).*', [companyA, invoiceA, 'IN-A-1'])
    expect(linked.rows[0]).toMatchObject({ id: invoiceA, invoice_number: 'IN-A-1', company_id: companyA })
  })

  it.each([
    ['originalet tillhör ett annat bolag', companyA, invoiceB, 'IN-B-7', 'credit_original_not_in_company'],
    ['okänt original', companyA, id(77), 'IN-A-1', 'credit_original_not_in_company'],
    ['fel fakturanummer', companyA, invoiceA, 'IN-A-2', 'credit_original_number_mismatch'],
    ['saknat fakturanummer', companyA, invoiceA, null, 'credit_original_reference_required'],
  ])('vägrar länken när %s', async (_label, company, invoice, number, message) => {
    await expect(db.query('select gridex_invoice_groups.credit_original_link_v1($1,$2,$3)', [company, invoice, number]))
      .rejects.toThrow(message)
  })

  it('vägrar länk till ett original som inte är utfärdat', async () => {
    await db.query(`update public.customer_invoices set status='draft', issued_at=null where id=$1`, [invoiceA])
    await expect(db.query('select gridex_invoice_groups.credit_original_link_v1($1,$2,$3)', [companyA, invoiceA, 'IN-A-1']))
      .rejects.toThrow('credit_original_not_issued')
  })

  it('positiv kontroll: ett korrekt låst underlag accepteras även utanför utfärdaren', async () => {
    await forge(companyA, invoiceA, () => {})
    const { body } = await creditBody(companyA, invoiceA)
    expect(body.original).toMatchObject({ invoiceId: invoiceA, invoiceNumber: 'IN-A-1' })
  })

  it.each([
    ['ett annat bolags fakturanummer', (body: Record<string, unknown>) => {
      body.original = { invoiceId: invoiceA, invoiceNumber: 'IN-B-7' }
    }, 'credit_original_number_mismatch'],
    ['ett annat bolags faktura-id', (body: Record<string, unknown>) => {
      body.original = { invoiceId: invoiceB, invoiceNumber: 'IN-B-7' }
    }, 'full_credit_original_link_invalid'],
    ['saknad originalreferens', (body: Record<string, unknown>) => { delete body.original }, 'full_credit_original_link_invalid'],
    ['saknat originalnummer', (body: Record<string, unknown>) => {
      body.original = { invoiceId: invoiceA }
    }, 'credit_original_reference_required'],
    ['belopp som inte spegelvänder originalet', (body: Record<string, unknown>) => {
      Object.assign(body, { amountExVat: '200.04', vatAmount: '50.02', amountIncVat: '250.06' })
    }, 'full_credit_original_amounts_not_mirrored'],
  ])('vägrar ett låst kreditunderlag med %s', async (_label, mutate, message) => {
    await expect(forge(companyA, invoiceA, mutate)).rejects.toThrow(message)
  })

  it('en kredit i bolag A kan inte peka på bolag B:s original (vakten före den bevarade FK:n)', async () => {
    await db.exec('savepoint guarded')
    await expect(forge(companyA, invoiceB, body => {
      body.original = { invoiceId: invoiceB, invoiceNumber: 'IN-B-7' }
    }, { intentInvoice: invoiceA })).rejects.toThrow('credit_original_not_in_company')
    await db.exec('rollback to savepoint guarded')
    await db.exec('alter table gridex_invoice_groups.full_credit_test_issues disable trigger full_credit_test_issue_original_link')
    await expect(forge(companyA, invoiceB, body => {
      body.original = { invoiceId: invoiceB, invoiceNumber: 'IN-B-7' }
    }, { intentInvoice: invoiceA })).rejects.toThrow('full_credit_test_issues_company_id_original_invoice_id_fkey')
  })

  it('bevarat skydd: en gruppkedja som pekar på ett annat bolags faktura ger ingen kreditlänk', async () => {
    // drafts.invoice_id references customer_invoices(id) only; the credit guard checks the company itself.
    const foreign = id(12)
    await db.query(`insert into public.customer_invoices(id,company_id,customer_id,source_system,status,currency,issued_at,invoice_number,
        invoice_reference,amount_ex_vat,vat_amount,amount_inc_vat)
      values($1,$2,$3,'invoice_group_v1','issued','SEK','2026-02-02T08:00:00Z','IN-B-9','ref-IN-B-9',200.04,50.02,250.06)`,
    [foreign, companyB, customerB])
    await db.query(`insert into gridex_invoice_groups.drafts(company_id,customer_id,billing_month,provider,environment,invoice_id,intent)
      values($1,$2,'2026-02','file_export','test',$3,'{}')`, [companyA, customerA, foreign])
    await db.query(`insert into gridex_invoice_groups.issue_outcomes(company_id,invoice_id,review_hash,outcome,number,series_key,
        actor_user_id,effective_at,due_date,result) values($1,$2,$3,'issued','IN-B-9','internal-test',$4,'2026-02-02T08:00:00Z','2026-03-04','{}')`,
    [companyA, foreign, hash, actor])
    await db.query(`insert into gridex_invoice_groups.customer_documents(company_id,invoice_id,customer_id,body,body_sha256)
      values($1,$2,$3,'\\x7b7d',encode(sha256('\\x7b7d'::bytea),'hex'))`, [companyA, foreign, customerA])
    await expect(forge(companyA, foreign, body => {
      body.original = { invoiceId: foreign, invoiceNumber: 'IN-B-9' }
    }, { intentInvoice: invoiceA })).rejects.toThrow('credit_original_not_in_company')
  })

  it('vägrar ett underlag vars kreditnummer skiljer sig från radens', async () => {
    await expect(forge(companyA, invoiceA, () => {}, { rowCreditNumber: 'KR-OTHER' }))
      .rejects.toThrow('full_credit_original_link_invalid')
  })
})
