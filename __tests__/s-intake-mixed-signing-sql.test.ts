// Granskning av c04365668: ett mixavtal från kundintaget ska gå att signera när den rörliga delen följer månad.
// Riktiga funktioner hela vägen: intaget, prisbilden, signeringslänken, importen och databasens spärr. Provet lägger aldrig själv in uppgiften i avtalet.
import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { createDatabaseBefore } from './helpers/signingChainDatabase'
import { prepareServiceRole } from './helpers/pgliteServiceClient'
import { CLIENT_A, REGISTRAR, seed } from './helpers/newBusinessGateDatabase'
import { importAgreement, seedSignable, signOnline, type Signable } from './helpers/signableContractFixture'
import { normalizeContractPricing } from '@/lib/pricing/contractPricingVersioning'

const io = vi.hoisted(() => ({ db: null as unknown, offer: null as Record<string, unknown> | null, commands: [] as Array<{ price_snapshot: { snapshot_json: Record<string, unknown> } }> }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => {
  const { pgliteServiceClient } = await import('./helpers/pgliteServiceClient')
  return { supabaseService: pgliteServiceClient(() => io.db as never) }
})
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ autoSendSigningLinkAfterCreate: vi.fn() }))
vi.mock('@/lib/customers/matchingService', () => ({ matchCustomerIdentity: async () => ({ candidates: [] }) }))
vi.mock('@/lib/grid-owners/platformGridOwnerResolver', () => ({ normalizeGridOwnerIdToOps: async () => ({ opsGridOwnerId: null }) }))
vi.mock('@/lib/customers/canonicalOnboarding', async original => ({ ...await original<Record<string, unknown>>(),
  onboardCustomerGraph: async (command: never) => { io.commands.push(command); throw Error('kommandot är sparat') } }))
vi.mock('@/lib/customer-contracts/db', async original => ({ ...await original<Record<string, unknown>>(), getContractOfferById: async () => io.offer }))
import { createCustomerGraph } from '@/app/admin/customers/actions.part-2'
import { loadOnlineSignatureReceipt } from '@/lib/customer-contracts/onlineSigning'
import { confirmStaffDynamicPriceConsentForImport, DYNAMIC_PRICE_RISK_VERSION, ensureDynamicPriceConsentForSigning } from '@/lib/customer-legal/dynamicPriceConsent'
import { parseMixedInterval } from '@/lib/customer-contracts/mixedInterval'
import { parseDelimitedCustomerRows } from '@/lib/customers/importParser'
import { isDynamicPriceContract } from '@/lib/customer-legal/obligations'

let db: PGlite, serie = 5000
beforeAll(async () => {
  db = await createDatabaseBefore('20270120679706')
  io.db = db
  await prepareServiceRole(db)
  await seed(db, `insert into auth.users(id,email) values ('${REGISTRAR}','ett@person.test');
    insert into user_profiles(id,email,full_name,user_status) values ('${REGISTRAR}','ett@person.test','Person ett','active');
    insert into admin_users(user_id,role,is_active) values ('${REGISTRAR}','super_admin',true);
    insert into companies(id,name,status,is_active) values ('${CLIENT_A}','Bolag A','active',true)`)
  await db.exec("update companies set lifecycle_status='active'")
  await db.exec(readFileSync('supabase/migrations/20260819070622_pr164_review_remediation_v2.sql', 'utf8').match(/^create or replace function private\.gridex_normalize_fixed_area_snapshot_v1[\s\S]*?^\$\$;$/m)![0])
}, 240000)
afterAll(async () => { await db?.close() })
beforeEach(async () => { io.commands = []; io.offer = null; await db.exec(`select set_config('request.jwt.claims','{"role":"service_role"}',false),set_config('request.jwt.claim.role','service_role',false)`) })

type Interval = 'monthly' | 'hourly' | 'quarterly'
/** Avtalsmallen som produktsidan sparar den. Sidan tillåter bara månad i dag; äldre mallar kan ha timme eller kvart. */
const template = (interval: Interval) => {
  const { snapshot } = normalizeContractPricing({ name: 'Mix', contractType: 'mixed', customerType: 'private', priceAreas: 'SE3', companyId: CLIENT_A, portfolioId: '10000000-0000-4000-8000-000000000001' })
  expect(snapshot.interval_resolution).toBe('monthly')
  return { id: 'mall', company_id: CLIENT_A, energy_direction: 'consumption', contract_type: 'mixed', name: 'Mix', version_snapshot: { pricing_snapshot: { ...snapshot, interval_resolution: interval } }, commercial_snapshot: {} }
}
const intake = (values: Record<string, unknown>) => createCustomerGraph({ companyId: CLIENT_A, actorUserId: REGISTRAR, customerType: 'private', firstName: 'Påhittad', lastName: 'Kund',
  email: 'kund@prov.test', country: 'SE', siteType: 'consumption', optionalFeeLines: [], contractStatus: 'draft', overrideReason: 'Prov', ...values } as never)

/** Avtalet får exakt de priser som intaget skickar till databasen (gridex_onboard_customer_graph sparar snapshot_json oförändrat på båda ställena). */
async function agreement(values: Record<string, unknown>): Promise<Signable> {
  await expect(intake(values)).rejects.toThrow('kommandot är sparat')
  const price = JSON.stringify(io.commands.at(-1)!.price_snapshot.snapshot_json).replaceAll("'", "''")
  const t = await seedSignable(db, serie += 100, CLIENT_A)
  await seed(db, `update customer_contracts set contract_type='mixed',price_snapshot='${price}' where id='${t.contract}';
    update contract_price_snapshots s set snapshot_json=j,snapshot_hash=encode(sha256(convert_to(j::text,'UTF8')),'hex') from (select id,'${price}'::jsonb||snapshot_json j from contract_price_snapshots) x where x.id=s.id and s.id='${t.snapshot}'`)
  return t
}
const status = async (t: Signable) => (await db.query<{ status: string }>('select status from customer_contracts where id=$1', [t.contract])).rows[0].status
const staff = (t: Signable, confirmed: boolean) => confirmStaffDynamicPriceConsentForImport({ companyId: CLIENT_A, customerId: t.customer, contractId: t.contract, confirmed, actorUserId: REGISTRAR, today: '2026-12-31' })
const own = (interval: Interval | null) => ({ contractTypeOverride: 'mixed', fixedPriceOrePerKwh: 80, spotMarkupOrePerKwh: 5, mixedIntervalResolution: interval })
const cases: [string, (interval: Interval) => Record<string, unknown>][] = [
  ['från avtalsmall', interval => { io.offer = template(interval); return { contractOfferId: 'mall' } }],
  ['kundspecifikt', interval => own(interval)],
]

it.each(cases)('månad, signerad PDF, %s: inget samtycke behövs i appen eller databasen', async (_, values) => {
  const t = await agreement(values('monthly'))
  expect(await staff(t, false)).toBe('not_required')
  await importAgreement(db, t, REGISTRAR)
  expect(await status(t)).toBe('signed')
})
it.each(cases)('månad, signeringslänk, %s: kunden får ingen fråga om timpris och kan signera', async (_, values) => {
  const t = await agreement(values('monthly'))
  expect(isDynamicPriceContract((await loadOnlineSignatureReceipt(t.token)).consent_contract_type)).toBe(false)
  await signOnline(db, t)
  expect(await status(t)).toBe('signed')
})
it.each(cases)('timme, signerad PDF, %s: samtycket krävs i appen och databasen', async (_, values) => {
  const t = await agreement(values('hourly'))
  await expect(staff(t, false)).rejects.toThrow('dynamic_price_consent_required')
  await expect(importAgreement(db, t, REGISTRAR)).rejects.toThrow('dynamic_price_consent_required')
  expect(await staff(t, true)).toBe('recorded')
  await importAgreement(db, t, REGISTRAR)
  expect(await status(t)).toBe('signed')
})
it.each(cases)('timme, signeringslänk, %s: samtycket krävs på sidan och i databasen', async (_, values) => {
  const t = await agreement(values('hourly')), receipt = await loadOnlineSignatureReceipt(t.token)
  expect(isDynamicPriceContract(receipt.consent_contract_type)).toBe(true)
  await expect(signOnline(db, t)).rejects.toThrow('dynamic_price_consent_required')
  await ensureDynamicPriceConsentForSigning({ companyId: CLIENT_A, customerId: t.customer, contractId: t.contract, contractType: receipt.consent_contract_type ?? null, accepted: true,
    riskInformationVersion: DYNAMIC_PRICE_RISK_VERSION, today: '2026-12-31', basis: { signatureRequestId: receipt.request_id, pricingSnapshotSha256: receipt.pricing_snapshot_sha256 } })
  await signOnline(db, t)
  expect(await status(t)).toBe('signed')
})

it('intaget nekar en signerad PDF med timpris utan bekräftat samtycke, men inte med månad', async () => {
  const pdf = { signedAgreementFile: new File(['%PDF-1.4'], 'avtal.pdf', { type: 'application/pdf' }), contractSigningMethod: 'uploaded_signed', contractSignedDate: '2026-12-01' }
  await expect(intake({ ...own('hourly'), ...pdf })).rejects.toThrow()
  expect(io.commands).toHaveLength(0)
  await expect(intake({ ...own('monthly'), ...pdf })).rejects.toThrow('kommandot är sparat')
})
it('ett kundspecifikt mixavtal utan val nekas, och ett eget val ändrar aldrig avtalsmallens uppgift', async () => {
  await expect(intake(own(null))).rejects.toMatchObject({ fieldErrors: { contractTypeOverride: expect.stringContaining('kolumnen mixad_del') } })
  expect(io.commands).toHaveLength(0)
  io.offer = template('hourly')
  await expect(intake({ contractOfferId: 'mall', mixedIntervalResolution: 'monthly' })).rejects.toThrow('kommandot är sparat')
  expect(io.commands[0].price_snapshot.snapshot_json.interval_resolution).toBe('hourly')
})
it('uppgiften i avtalets kommersiella underlag räcker, och saknas den överallt krävs samtycke', async () => {
  const t = await agreement(own('monthly'))
  const without = (commercial: string) => seed(db, `update customer_contracts set price_snapshot=price_snapshot-'interval_resolution',commercial_snapshot='${commercial}' where id='${t.contract}';
    update contract_price_snapshots set snapshot_json=snapshot_json-'interval_resolution',snapshot_hash=encode(sha256(convert_to((snapshot_json-'interval_resolution')::text,'UTF8')),'hex') where id='${t.snapshot}'`)
  await without('{}')
  expect(isDynamicPriceContract((await loadOnlineSignatureReceipt(t.token)).consent_contract_type)).toBe(true)
  await expect(staff(t, false)).rejects.toThrow('dynamic_price_consent_required')
  await expect(signOnline(db, t)).rejects.toThrow('dynamic_price_consent_required')
  await without('{"pricing_snapshot":{"interval_resolution":"monthly"}}')
  expect(isDynamicPriceContract((await loadOnlineSignatureReceipt(t.token)).consent_contract_type)).toBe(false)
  expect(await staff(t, false)).toBe('not_required')
  await signOnline(db, t)
  expect(await status(t)).toBe('signed')
})

it('databasens kundregistrering sparar månaden på både avtalet och den låsta prisraden', async () => {
  await expect(intake(own('monthly'))).rejects.toThrow('kommandot är sparat')
  const { rows } = await db.query<{ result: { contract_id: string } }>('select canonical_onboard_customer_graph($1::jsonb) result', [JSON.stringify(io.commands[0])])
  expect((await db.query(`select c.contract_type,c.price_snapshot->>'interval_resolution' avtal,s.snapshot_json->>'interval_resolution' låst
    from customer_contracts c join contract_price_snapshots s on s.id=c.contract_price_snapshot_id where c.id=$1`, [rows[0].result.contract_id])).rows)
    .toEqual([{ contract_type: 'mixed', avtal: 'monthly', låst: 'monthly' }])
})
it.each([['månad', 'monthly'], ['Timme', 'hourly'], [' per kvart ', 'quarterly'], ['monthly', 'monthly'], ['vecka', null], ['', null]])('filimportens mixad_del: %j', (word, expected) => {
  expect(parseMixedInterval(word)).toBe(expected)
})
it('filens kolumn mixad_del läses in', () => {
  expect(parseDelimitedCustomerRows('förnamn;efternamn;mixad_del\nPåhittad;Kund;månad').rows[0]).toMatchObject({ mixed_interval_resolution: 'månad' })
})
