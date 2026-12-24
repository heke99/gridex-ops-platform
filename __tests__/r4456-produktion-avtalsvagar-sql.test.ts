// r4456: NY.60
// Customer service and the final signing on the website, from the real service code to the real functions and table.
// The captured schema plus the migration runs in PGlite. Only the production barrier is active on the contract
// table: price, publication and signing rules have their own tests.
import { createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

type Json = Record<string, unknown>
const io = vi.hoisted(() => ({ db: null as unknown }))
vi.mock('server-only', () => ({}))
/** Each call is one statement, so a refusal undoes everything that call wrote, as it does over PostgREST. */
vi.mock('@/lib/supabase/service', () => {
  const run = async (sql: string, params: unknown[]) => {
    const db = io.db as PGlite
    await db.exec('SAVEPOINT call')
    try { const { rows } = await db.query<{ result: unknown }>(sql, params); await db.exec('RELEASE SAVEPOINT call'); return { data: rows[0]?.result ?? null, error: null } }
    catch (error) { await db.exec('ROLLBACK TO SAVEPOINT call'); const { message, code } = error as { message: string; code: string }; return { data: null, error: { message, code } } }
  }
  const from = (table: string) => {
    let row: Json | null = null, insert = false
    const where: [string, unknown][] = []
    const query = {
      insert: (value: Json) => { row = value; insert = true; return query }, update: (value: Json) => { row = value; return query },
      eq: (column: string, value: unknown) => { where.push([column, value]); return query }, select: () => query,
      maybeSingle: () => query.single(),
      single: () => {
        const filter = (from: number) => where.map(([column], i) => `${column}=$${i + from}`).join(' AND '), values = where.map(([, value]) => value)
        if (!row) return run(`SELECT to_jsonb(${table}) AS result FROM public.${table} WHERE ${filter(1)}`, values)
        const own = row, columns = Object.keys(own).filter(key => own[key] !== undefined), source = `jsonb_populate_record(null::public.${table},$1)`
        return insert ? run(`INSERT INTO public.${table}(${columns}) SELECT ${columns} FROM ${source} RETURNING to_jsonb(${table}) AS result`, [JSON.stringify(own)])
          : run(`UPDATE public.${table} SET (${columns})=(SELECT ${columns} FROM ${source}) WHERE ${filter(2)} RETURNING to_jsonb(${table}) AS result`, [JSON.stringify(own), ...values])
      },
    }
    return query
  }
  const rpc = (name: string, input: Json) => run(`SELECT public.${name}(${Object.keys(input).map((key, i) => `${key}=>$${i + 1}`)}) AS result`,
    Object.values(input).map(value => value !== null && typeof value === 'object' ? JSON.stringify(value) : value))
  return { supabaseService: { from, rpc } }
})

import { createCustomerContract, updateCustomerContract } from '@/lib/customer-contracts/db'
import { PRODUCTION_OFFERS_CLOSED_MESSAGE } from '@/lib/production/offerGate'
import { finalizeWebsiteContractSignature } from '@/lib/website/customerApplicationCommunication'
import { readMigration } from './helpers/canonicalPgliteSchema'
import { applyForwardMigration } from './helpers/forwardMigration'
import { createFullCanonicalDatabase } from './helpers/fullCanonicalSchemaDatabase'
import { seedTwoTenants } from './helpers/twoTenantNativeSql'

const id = (n: number) => `35100000-0000-4000-8000-${String(n).padStart(12, '0')}`
const A = id(1), B = id(2), CUSTOMER: Json = { [A]: id(10), [B]: id(20) }, OFFER: Json = { [A]: id(11), [B]: id(21) }
const sha = (text: string) => createHash('sha256').update(text).digest('hex')
let db: PGlite
const rows = async (sql: string, params: unknown[] = []) => (await db.query<Json>(sql, params)).rows
async function seed(sql: string, params: unknown[] = []) {
  await db.exec('SET session_replication_role=replica'); await db.query(sql, params); await db.exec('SET session_replication_role=origin')
}
const put = (table: string, row: Json) => { const columns = Object.keys(row); return seed(`INSERT INTO public.${table}(${columns}) SELECT ${columns} FROM jsonb_populate_record(null::public.${table},$1)`, [JSON.stringify(row)]) }
const switchOn = (company: string) => seed("INSERT INTO gridex_production_settings.offer_decisions(company_id,enabled,valid_from,reason,decided_by) VALUES($1,true,'2026-01-01','Beslut i provet',$2)", [company, id(5)])

beforeAll(async () => {
  db = await createFullCanonicalDatabase(); io.db = db
  // The schema capture has no rows: these are the catalogue rows the record rules need.
  await db.exec(`insert into gridex_correction_process.epochs(table_name) select distinct c.relname from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where t.tgname = 'e035_process_after_write' on conflict do nothing`)
  for (const file of ['20261001070000_ediel_finance_copy_class_retention.sql', '20261001015945_ediel_process_journal_class_retention.sql', '20261001012305_ediel_customer_record_class_retention.sql']) {
    await db.exec(readMigration(file).match(/^INSERT INTO gridex_ediel_retention\.\w+_class_catalog[\s\S]*?;$/m)![0])
  }
  await seedTwoTenants(db, { companyA: A, companyB: B, adminA: id(3), adminB: id(4) })
  for (const company of [A, B]) {
    await put('customers', { id: CUSTOMER[company], company_id: company, customer_number: `K-${company.slice(-1)}`, customer_type: 'private' })
    await put('contract_offers', { id: OFFER[company], company_id: company, name: 'Syntetiskt erbjudande', slug: `syntetiskt-${company.slice(-1)}`, contract_type: 'variable_hourly', energy_direction: 'production', offer_version: 'v1', vat_rate: 0.25 })
  }
  await applyForwardMigration(db, '20261229100000_ediel_production_company_settings')
  await db.exec('ALTER TABLE public.customer_contracts DISABLE TRIGGER USER;ALTER TABLE public.customer_contracts ENABLE TRIGGER zz_customer_contracts_production_offer_open')
}, 300_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { await db.exec("BEGIN;SELECT set_config('request.jwt.claims','{\"role\":\"service_role\"}',true),set_config('request.jwt.claim.role','service_role',true)") })
afterEach(async () => { await db.exec('ROLLBACK') })
const contracts = () => rows('SELECT id,company_id,status,energy_direction,signed_at FROM public.customer_contracts ORDER BY id')

describe('customer service (NY.60)', () => {
  const create = (company = A, energyDirection: 'production' | 'consumption' = 'production', contractOfferId = OFFER[company] as string | null) => createCustomerContract({ companyId: company, customerId: CUSTOMER[company] as string,
    contractOfferId, sourceType: 'catalog', status: 'draft', contractName: 'Syntetiskt avtal', contractType: 'variable_hourly', energyDirection, greenFeeMode: 'none' })
  const send = (contract: { id: string }, company = A) => updateCustomerContract({ id: contract.id, companyId: company, customerId: CUSTOMER[company] as string, status: 'pending_signature',
    contractName: 'Ändrat namn', contractType: 'variable_hourly', greenFeeMode: 'none' } as Parameters<typeof updateCustomerContract>[0])

  it('is refused with a readable reason while off, and nothing is saved', async () => {
    await expect(create()).rejects.toThrow(PRODUCTION_OFFERS_CLOSED_MESSAGE)
    expect(await contracts()).toEqual([])
    expect(await create(A, 'consumption', null)).toMatchObject({ status: 'draft', energy_direction: 'consumption' })
  })
  it('creates and sends the contract while on, for the own company only', async () => {
    await switchOn(A)
    const contract = await create()
    expect(contract).toMatchObject({ company_id: A, status: 'draft', energy_direction: 'production' })
    expect(await send(contract)).toMatchObject({ status: 'pending_signature', contract_name: 'Ändrat namn' })
    await expect(create(B)).rejects.toThrow(PRODUCTION_OFFERS_CLOSED_MESSAGE)
  })
  it('cannot send a contract that was prepared before the shutdown, and changes nothing on it', async () => {
    await put('customer_contracts', { id: id(50), company_id: A, customer_id: CUSTOMER[A], contract_offer_id: OFFER[A], status: 'draft', contract_name: 'Första namnet', energy_direction: 'production' })
    await expect(send({ id: id(50) })).rejects.toThrow(PRODUCTION_OFFERS_CLOSED_MESSAGE)
    expect(await rows('SELECT status,contract_name FROM public.customer_contracts')).toEqual([{ status: 'draft', contract_name: 'Första namnet' }])
  })
})

describe('final signing on the website (NY.60)', () => {
  const ACCEPTED = '2026-10-01T10:00:00.000Z', REFERENCE = 'SYNTETISK-1', LOCK = { locked_at: '2026-09-01T00:00:00Z' }
  const DOCUMENT = { id: id(68), title: 'Villkor', body: 'Syntetiska villkor' }
  const offer = { id: id(60), company_id: A, energy_direction: 'production', contract_publication_version_id: id(61), contract_product_id: id(62), contract_product_version_id: id(63), legal_bundle_version_id: id(64),
    price_plan_id: id(65), price_plan_version_id: id(66), price_book_id: null, legal_versions: [{ id: DOCUMENT.id, type: 'terms' }] }
  async function chain() {
    const hash = { content_sha256: sha('synthetic') }
    await put('public_contract_offers', { id: offer.id, company_id: A, public_name: 'Syntetisk produktion', energy_direction: 'production' })
    await put('contract_product_versions', { id: offer.contract_product_version_id, contract_product_id: offer.contract_product_id, version_number: 1, customer_type: 'private', contract_type: 'variable_hourly', pricing_model: 'spot', energy_direction: 'production', status: 'approved', ...hash, ...LOCK })
    await put('price_plan_versions', { id: offer.price_plan_version_id, company_id: A, price_plan_id: offer.price_plan_id, version_number: 1, status: 'published', ...hash, ...LOCK })
    await put('legal_bundle_versions', { id: offer.legal_bundle_version_id, company_id: A, contract_product_version_id: offer.contract_product_version_id, version_number: 1, legal_mode: 'ops_standard', status: 'published', ...hash, ...LOCK })
    await put('legal_bundle_version_documents', { id: DOCUMENT.id, legal_bundle_version_id: offer.legal_bundle_version_id, module_key: 'terms', title: DOCUMENT.title, rendered_body: DOCUMENT.body, content_sha256: sha(DOCUMENT.body) })
    await put('contract_publication_versions', { id: offer.contract_publication_version_id, contract_publication_id: id(67), version_number: 1, contract_product_version_id: offer.contract_product_version_id, legal_bundle_version_id: offer.legal_bundle_version_id,
      price_plan_version_id: offer.price_plan_version_id, legacy_public_contract_offer_id: offer.id, offer_reference: REFERENCE, customer_type: 'private', channel: 'website', energy_direction: 'production', status: 'published', ...hash, ...LOCK })
    await put('customer_contracts', { id: id(70), company_id: A, customer_id: CUSTOMER[A], status: 'pending_signature', energy_direction: 'production', public_contract_offer_id: offer.id, offer_reference: REFERENCE,
      contract_publication_version_id: offer.contract_publication_version_id, contract_product_version_id: offer.contract_product_version_id, price_plan_version_id: offer.price_plan_version_id, legal_bundle_version_id: offer.legal_bundle_version_id,
      contract_price_snapshot_id: id(71), metadata: { website_application_id: id(72) } })
    await put('contract_price_snapshots', { id: id(71), company_id: A, contract_id: id(70), snapshot_hash: sha('price'), price_plan_version_id: offer.price_plan_version_id })
    await put('website_customer_applications', { id: id(72), company_id: A, external_customer_id: 'extern-1', customer_id: CUSTOMER[A], contract_id: id(70), public_contract_offer_id: offer.id, offer_reference: REFERENCE })
  }
  const sign = () => finalizeWebsiteContractSignature({ companyId: A, customerId: CUSTOMER[A], contract: { id: id(70), contract_price_snapshot_id: id(71) }, applicationId: id(72), publicOffer: offer, offerReference: REFERENCE, acceptedAt: ACCEPTED,
    legalVersions: [{ id: DOCUMENT.id, type: 'terms', module_key: 'terms', version: 'v1', title: DOCUMENT.title, body: DOCUMENT.body, published_at: ACCEPTED, content_sha256: sha(DOCUMENT.body), legal_bundle_version_id: offer.legal_bundle_version_id }],
    rawPayload: {} } as unknown as Parameters<typeof finalizeWebsiteContractSignature>[0])
  const saved = async () => ({ contracts: await contracts(), acceptances: (await rows('SELECT id FROM public.customer_legal_acceptances')).length, evidence: (await rows('SELECT id FROM public.customer_contract_evidence')).length })

  it('is refused with the real reason while off: no signature, acceptance or evidence is saved', async () => {
    await chain(); const before = await saved()
    await expect(sign()).rejects.toMatchObject({ message: PRODUCTION_OFFERS_CLOSED_MESSAGE, code: 'production_offers_closed', status: 409 })
    expect(await saved()).toEqual(before); expect(before).toMatchObject({ acceptances: 0, contracts: [{ status: 'pending_signature', signed_at: null }] })
  })
  it("is refused for the own company when only company B has turned it on", async () => {
    await chain(); await switchOn(B)
    await expect(sign()).rejects.toMatchObject({ code: 'production_offers_closed' })
  })
  it('signs with the acceptance saved while on', async () => {
    await chain(); await switchOn(A)
    expect((await sign()).contract).toMatchObject({ status: 'signed' })
    expect(await saved()).toMatchObject({ acceptances: 1, contracts: [{ id: id(70), company_id: A, status: 'signed' }] })
  })
  it('keeps the general reason for every other refusal', async () => {
    await chain(); await switchOn(A); await seed('UPDATE public.price_plan_versions SET locked_at=NULL')
    await expect(sign()).rejects.toMatchObject({ code: 'contract_signature_finalize_failed', status: 500 })
  })
})
